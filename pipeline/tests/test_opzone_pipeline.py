"""Tests for OpZone calibration, streaming extraction, geometry, and bundle."""
from __future__ import annotations

import copy
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

import calibration_check
import extract_opzone
import fetch_maps
import geometry

REPO_ROOT = Path(__file__).resolve().parents[2]
MAPS_PATH = REPO_ROOT / "app" / "public" / "data" / "maps.json"
BUNDLE_PATH = REPO_ROOT / "app" / "public" / "data" / "opzone_bundle.json"

SPLIT_TRANSFORM = {
    "x_multiplier": 7.8e-05,
    "y_multiplier": -7.8e-05,
    "x_scalar_to_add": 0.842188,
    "y_scalar_to_add": 0.697578,
}

PRD_KILL_FIELDS = [
    "series_id",
    "round_id",
    "clock_s",
    "map",
    "side",
    "team_id",
    "player",
    "agent",
    "op_x",
    "op_y",
    "vic_x",
    "vic_y",
]
PRD_DEATH_FIELDS = [
    "series_id",
    "round_id",
    "clock_s",
    "map",
    "side",
    "team_id",
    "player",
    "agent",
    "x",
    "y",
    "killer_weapon",
    "pre_util",
]
KILL_INDEX = {name: index for index, name in enumerate(PRD_KILL_FIELDS)}
DEATH_INDEX = {name: index for index, name in enumerate(PRD_DEATH_FIELDS)}


def test_game_to_minimap_uses_verified_formula():
    u, v = geometry.game_to_minimap(-3450.0, -10050.0, SPLIT_TRANSFORM)
    assert u == pytest.approx(-10050.0 * 7.8e-05 + 0.842188)
    assert v == pytest.approx(-3450.0 * -7.8e-05 + 0.697578)
    assert 0.0 <= u <= 1.0
    assert 0.0 <= v <= 1.0


def test_segment_intersects_circle_cases():
    p1, p2 = (0.0, 0.0), (100.0, 0.0)
    assert geometry.segment_intersects_circle(p1, p2, (50.0, 0.0), 10.0)
    assert geometry.segment_intersects_circle(p1, p2, (50.0, 10.0), 10.0)
    assert not geometry.segment_intersects_circle(p1, p2, (50.0, 10.1), 10.0)
    assert geometry.segment_intersects_circle(p1, p2, (-5.0, 0.0), 10.0)
    assert not geometry.segment_intersects_circle(p1, p2, (-11.0, 0.0), 10.0)
    assert geometry.segment_intersects_circle(p1, p2, (110.0, 0.0), 10.0)
    assert geometry.segment_intersects_circle(
        (10.0, 10.0), (10.0, 10.0), (15.0, 10.0), 5.0
    )
    with pytest.raises(ValueError):
        geometry.segment_intersects_circle(p1, p2, (0.0, 0.0), -1.0)


def test_segment_intersects_segment_cases():
    intersects = geometry.segment_intersects_segment
    assert intersects((0, 0), (100, 100), (0, 100), (100, 0))
    assert not intersects((0, 0), (10, 0), (20, 1), (30, 1))
    assert not intersects((0, 0), (100, 0), (0, 10), (100, 10))
    assert intersects((0, 0), (50, 0), (50, 0), (50, 50))
    assert intersects((0, 0), (100, 0), (50, 0), (50, 50))
    assert intersects((0, 0), (100, 0), (50, 0), (150, 0))
    assert not intersects((0, 0), (10, 0), (20, 0), (30, 0))
    assert intersects((20, 0), (80, 0), (0, 0), (100, 0))


def test_find_optimal_smokes_clusters_and_determinism():
    cluster_a = [((0.0, y), (2000.0, y)) for y in (0.0, 100.0, 200.0)]
    cluster_b = [((0.0, 5000.0), (2000.0, 5000.0))]
    segments = cluster_a + cluster_b
    radius = 410.0

    chosen = geometry.find_optimal_smokes(segments, radius, k=1)
    assert chosen == [(500.0, 0.0)]
    covered = [
        index
        for index, (p1, p2) in enumerate(segments)
        if geometry.segment_intersects_circle(p1, p2, chosen[0], radius)
    ]
    assert covered == [0, 1, 2]

    two = geometry.find_optimal_smokes(segments, radius, k=2)
    assert len(two) == 2
    assert two == geometry.find_optimal_smokes(segments, radius, k=2)
    assert two[0] == chosen[0]
    assert geometry.segment_intersects_circle(
        segments[3][0], segments[3][1], two[1], radius
    )
    assert geometry.find_optimal_smokes([], radius, k=2) == []


def test_find_optimal_smokes_tie_breaks_to_smallest_candidate():
    segments = [((0.0, y), (2000.0, y)) for y in (0.0, 100.0, 5000.0, 5100.0)]
    chosen = geometry.find_optimal_smokes(segments, 410.0, k=1)
    assert chosen == [(500.0, 0.0)]
    with pytest.raises(ValueError):
        geometry.find_optimal_smokes(segments, 410.0, k=0)
    with pytest.raises(ValueError):
        geometry.find_optimal_smokes(segments, -1.0, k=1)


def test_build_maps_payload_filters_and_transforms():
    raw = [
        {
            "displayName": "Test Map",
            "uuid": "u1",
            "mapUrl": "/Game/Maps/Test/Test",
            "displayIcon": "https://example.test/icon.png",
            "xMultiplier": 1e-4,
            "yMultiplier": -1e-4,
            "xScalarToAdd": 0.5,
            "yScalarToAdd": 0.5,
            "callouts": [
                {
                    "regionName": "Mid",
                    "superRegionName": "B",
                    "location": {"x": 1000.0, "y": 2000.0},
                }
            ],
        },
        {
            "displayName": "Arena",
            "uuid": "u2",
            "displayIcon": None,
            "xMultiplier": 1e-4,
            "yMultiplier": -1e-4,
            "xScalarToAdd": 0.5,
            "yScalarToAdd": 0.5,
            "callouts": [],
        },
        {
            "displayName": "Zero",
            "uuid": "u3",
            "displayIcon": "https://example.test/zero.png",
            "xMultiplier": 0.0,
            "yMultiplier": 0.0,
            "xScalarToAdd": 0.0,
            "yScalarToAdd": 0.0,
            "callouts": [],
        },
    ]
    payload = fetch_maps.build_maps_payload(raw, "https://example.test/maps")
    assert payload["source"] == "https://example.test/maps"
    assert [item["key"] for item in payload["maps"]] == ["test map"]
    callout = payload["maps"][0]["callouts"][0]
    assert callout["name"] == "Mid"
    assert callout["region"] == "B"
    assert callout["u"] == pytest.approx(0.7)
    assert callout["v"] == pytest.approx(0.4)

    outside = copy.deepcopy(raw[0])
    outside["callouts"][0]["location"] = {"x": 10000.0, "y": 10000.0}
    with pytest.raises(ValueError):
        fetch_maps.build_maps_payload([outside])


def test_saved_maps_calibration_is_complete():
    payload = json.loads(MAPS_PATH.read_text(encoding="utf-8"))
    maps = {item["key"]: item for item in payload["maps"]}
    assert len(maps) == 13
    for required in ("ascent", "bind", "haven", "split", "summit", "corrode"):
        assert required in maps
    for map_meta in maps.values():
        assert map_meta["minimap_url"].startswith("https://")
        assert map_meta["callouts"]
        for callout in map_meta["callouts"]:
            assert 0.0 <= callout["u"] <= 1.0
            assert 0.0 <= callout["v"] <= 1.0


BASE = datetime(2026, 1, 1, tzinfo=timezone.utc)


def _iso(seconds: float) -> str:
    return (
        (BASE + timedelta(seconds=seconds))
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def _epoch(seconds: float) -> float:
    return (BASE + timedelta(seconds=seconds)).timestamp()


def _feed_start():
    return {"type": "grid-started-feed"}


def _round_start(game_id: str, round_id: str):
    return {
        "type": "game-started-round",
        "actor": {"id": game_id},
        "target": {"id": round_id},
    }


def _freeze(game_id: str, players: list[dict]):
    teams: dict[tuple[str, str], list[dict]] = {}
    for player in players:
        teams.setdefault((player["team"], player["side"]), []).append(player)
    team_payloads = []
    for (team_id, side), members in teams.items():
        team_payloads.append(
            {
                "id": team_id,
                "side": side,
                "players": [
                    {
                        "id": member["pid"],
                        "name": member["name"],
                        "character": {"name": member["agent"]},
                        "inventory": {
                            "items": [{"id": "operator"}]
                            if member.get("has_op")
                            else [{"id": "melee"}]
                        },
                    }
                    for member in members
                ],
            }
        )
    return {
        "type": "round-ended-freezetime",
        "seriesState": {"games": [{"id": game_id, "teams": team_payloads}]},
    }


def _kill(
    actor: dict,
    target: dict,
    weapon: str | None,
    *,
    cumulative_weapon: str | None = None,
    include_delta_weapon: bool = True,
):
    def state(player: dict) -> dict:
        return {
            "id": player["pid"],
            "name": player["name"],
            "teamId": player["team"],
            "side": player["side"],
            "game": {"position": {"x": player["x"], "y": player["y"]}},
            "round": {},
        }

    actor_payload = {"id": actor["pid"], "state": state(actor)}
    if cumulative_weapon is not None:
        actor_payload["state"]["round"] = {
            "weaponKills": {cumulative_weapon: 1}
        }
    delta_round: dict = {}
    if include_delta_weapon:
        delta_round["weaponKills"] = {weapon: 1} if weapon is not None else {}
    actor_payload["stateDelta"] = {"round": delta_round}
    return {
        "type": "player-killed-player",
        "actor": actor_payload,
        "target": {"id": target["pid"], "state": state(target)},
    }


def _roster_row(team: str, agent: str) -> dict:
    return {"team_id": team, "agent": agent}


def _round_players(players: list[dict]) -> list[dict]:
    return [
        {
            "pid": player["pid"],
            "name": player["name"],
            "team": player["team"],
            "side": player["side"],
            "agent": player["agent"],
            "has_op": player.get("has_op", False),
            "x": player.get("x", 0.0),
            "y": player.get("y", 0.0),
        }
        for player in players
    ]


def test_extract_from_envelopes_rollback_invalid_session_and_pre_util():
    g1, g2, g3 = "game-1", "game-2", "game-3"
    series_games = {
        g1: {"map": "split", "valid": True},
        g2: {"map": "haven", "valid": True},
        g3: {"map": "lotus", "valid": False},
    }
    roster = {
        (g1, "p1"): _roster_row("t1", "sova"),
        (g1, "p2"): _roster_row("t2", "jett"),
        (g1, "p3"): _roster_row("t1", "omen"),
        (g1, "p4"): _roster_row("t2", "raze"),
        (g2, "p5"): _roster_row("t3", "chamber"),
        (g2, "p6"): _roster_row("t4", "viper"),
        (g3, "p7"): _roster_row("t5", "kay/o"),
        (g3, "p8"): _roster_row("t6", "skye"),
    }
    g1_round1 = _round_players(
        [
            {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "agent": "sova"},
            {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "agent": "jett"},
            {"pid": "p3", "name": "Charlie", "team": "t1", "side": "attacker", "agent": "omen", "has_op": True},
            {"pid": "p4", "name": "Delta", "team": "t2", "side": "defender", "agent": "raze"},
        ]
    )
    g1_round2 = _round_players(
        [
            {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "agent": "sova"},
            {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "agent": "jett", "has_op": True},
            {"pid": "p3", "name": "Charlie", "team": "t1", "side": "attacker", "agent": "omen"},
            {"pid": "p4", "name": "Delta", "team": "t2", "side": "defender", "agent": "raze"},
        ]
    )
    g2_round1 = _round_players(
        [
            {"pid": "p5", "name": "Echo", "team": "t3", "side": "attacker", "agent": "chamber"},
            {"pid": "p6", "name": "Foxtrot", "team": "t4", "side": "defender", "agent": "viper", "has_op": True},
        ]
    )
    g3_round1 = _round_players(
        [
            {"pid": "p7", "name": "Golf", "team": "t5", "side": "attacker", "agent": "kay/o"},
            {"pid": "p8", "name": "Hotel", "team": "t6", "side": "defender", "agent": "skye", "has_op": True},
        ]
    )
    casts = [
        (_epoch(37.2), g1, "p3", "out-of-window"),
        (_epoch(38.8), g1, "p3", "dark-cover"),
        (_epoch(39.0), g1, "p1", "owl-drone"),
        (_epoch(40.5), g1, "p1", "recon-bolt"),
        (_epoch(40.8), g1, "p4", "boom-bot"),
        (_epoch(41.3), g1, "p1", "shock-bolt"),
    ]
    envelopes = [
        {"occurredAt": _iso(-1.0), "events": [_feed_start()]},
        {"occurredAt": _iso(-0.5), "events": [_round_start(g1, "round-1")]},
        {"occurredAt": _iso(0.0), "events": [_freeze(g1, g1_round1)]},
        {
            "occurredAt": _iso(10.0),
            "events": [
                _kill(
                    {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "x": 100.4, "y": 200.2},
                    {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "x": 300.6, "y": 400.8},
                    "operator",
                )
            ],
        },
        {"occurredAt": _iso(29.5), "events": [_round_start(g1, "round-2")]},
        {"occurredAt": _iso(30.0), "events": [_freeze(g1, g1_round2)]},
        {
            "occurredAt": _iso(42.3),
            "events": [
                _kill(
                    {"pid": "p3", "name": "Charlie", "team": "t1", "side": "attacker", "x": 10.0, "y": 20.0},
                    {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "x": 500.4, "y": -600.6},
                    "vandal",
                )
            ],
        },
        {"occurredAt": _iso(50.0), "events": [_feed_start()]},
        {"occurredAt": _iso(51.0), "events": [_round_start(g2, "round-1")]},
        {"occurredAt": _iso(51.5), "events": [_freeze(g2, g2_round1)]},
        {
            "occurredAt": _iso(60.0),
            "events": [
                _kill(
                    {"pid": "p5", "name": "Echo", "team": "t3", "side": "attacker", "x": -2000.4, "y": -5000.2},
                    {"pid": "p6", "name": "Foxtrot", "team": "t4", "side": "defender", "x": -2500.6, "y": -5500.8},
                    "operator",
                )
            ],
        },
        {
            "occurredAt": _iso(61.0),
            "events": [{"type": "series-!started-game", "target": {"id": g2}}],
        },
        {"occurredAt": _iso(70.0), "events": [_round_start(g3, "round-1")]},
        {"occurredAt": _iso(70.5), "events": [_freeze(g3, g3_round1)]},
        {
            "occurredAt": _iso(75.0),
            "events": [
                _kill(
                    {"pid": "p7", "name": "Golf", "team": "t5", "side": "attacker", "x": 5.0, "y": 6.0},
                    {"pid": "p8", "name": "Hotel", "team": "t6", "side": "defender", "x": 7.0, "y": 8.0},
                    "operator",
                )
            ],
        },
    ]

    result = extract_opzone.extract_from_envelopes(
        envelopes, "999", series_games, roster, casts
    )

    assert result["kills"] == [
        {
            "series_id": "999",
            "round_id": "1:round-1",
            "clock_s": 10.0,
            "map": "split",
            "side": "attack",
            "team_id": "t1",
            "player": "Alpha",
            "agent": "sova",
            "op_x": 100,
            "op_y": 200,
            "vic_x": 301,
            "vic_y": 401,
        }
    ]
    assert result["deaths"] == [
        {
            "series_id": "999",
            "round_id": "1:round-2",
            "clock_s": 12.3,
            "map": "split",
            "side": "defense",
            "team_id": "t2",
            "player": "Bravo",
            "agent": "jett",
            "x": 500,
            "y": -601,
            "killer_weapon": "vandal",
            "pre_util": [
                {"ability": "shock-bolt", "agent": "sova", "dt_s": 1.0},
                {"ability": "recon-bolt", "agent": "sova", "dt_s": 1.8},
                {"ability": "owl-drone", "agent": "sova", "dt_s": 3.3},
            ],
        }
    ]
    assert result["stats"]["dropped_kills"] == 1
    assert result["stats"]["dropped_deaths"] == 1
    assert result["stats"]["kills_total"] == 3


def test_extract_single_feed_keeps_unprefixed_round_id():
    game_id = "game-1"
    series_games = {game_id: {"map": "split", "valid": True}}
    roster = {
        (game_id, "p1"): _roster_row("t1", "sova"),
        (game_id, "p2"): _roster_row("t2", "jett"),
    }
    players = _round_players(
        [
            {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "agent": "sova"},
            {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "agent": "jett"},
        ]
    )
    envelopes = [
        {"occurredAt": _iso(-1.0), "events": [_feed_start()]},
        {"occurredAt": _iso(-0.5), "events": [_round_start(game_id, "round-1")]},
        {"occurredAt": _iso(0.0), "events": [_freeze(game_id, players)]},
        {
            "occurredAt": _iso(12.5),
            "events": [
                _kill(
                    {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "x": 10.0, "y": 20.0},
                    {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "x": 30.0, "y": 40.0},
                    "operator",
                )
            ],
        },
    ]
    result = extract_opzone.extract_from_envelopes(
        envelopes, "777", series_games, roster
    )
    assert [kill["round_id"] for kill in result["kills"]] == ["round-1"]
    assert result["kills"][0]["clock_s"] == 12.5
    assert result["kills"][0]["side"] == "attack"
    assert result["deaths"] == []


def test_extract_uses_per_kill_weapon_delta_not_cumulative_state():
    game_id = "game-1"
    series_games = {game_id: {"map": "split", "valid": True}}
    roster = {
        (game_id, "p1"): _roster_row("t1", "sova"),
        (game_id, "p2"): _roster_row("t2", "jett"),
    }
    players = _round_players(
        [
            {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "agent": "sova"},
            {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "agent": "jett", "has_op": True},
        ]
    )
    envelopes = [
        {"occurredAt": _iso(-1.0), "events": [_feed_start()]},
        {"occurredAt": _iso(-0.5), "events": [_round_start(game_id, "round-1")]},
        {"occurredAt": _iso(0.0), "events": [_freeze(game_id, players)]},
        {
            "occurredAt": _iso(9.0),
            "events": [
                _kill(
                    {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "x": 10.0, "y": 20.0},
                    {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "x": 30.0, "y": 40.0},
                    None,
                    cumulative_weapon="operator",
                    include_delta_weapon=False,
                )
            ],
        },
    ]
    result = extract_opzone.extract_from_envelopes(
        envelopes, "778", series_games, roster
    )
    assert result["kills"] == []
    assert len(result["deaths"]) == 1
    assert result["deaths"][0]["killer_weapon"] is None
    assert result["deaths"][0]["player"] == "Bravo"


def test_extract_skips_out_of_bounds_positions():
    game_id = "game-1"
    series_games = {game_id: {"map": "split", "valid": True}}
    roster = {
        (game_id, "p1"): _roster_row("t1", "sova"),
        (game_id, "p2"): _roster_row("t2", "jett"),
    }
    players = _round_players(
        [
            {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "agent": "sova"},
            {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "agent": "jett", "has_op": True},
        ]
    )
    envelopes = [
        {"occurredAt": _iso(-1.0), "events": [_feed_start()]},
        {"occurredAt": _iso(-0.5), "events": [_round_start(game_id, "round-1")]},
        {"occurredAt": _iso(0.0), "events": [_freeze(game_id, players)]},
        {
            "occurredAt": _iso(8.0),
            "events": [
                _kill(
                    {"pid": "p1", "name": "Alpha", "team": "t1", "side": "attacker", "x": -50000.4, "y": -1000.2},
                    {"pid": "p2", "name": "Bravo", "team": "t2", "side": "defender", "x": -49900.6, "y": -900.8},
                    "operator",
                )
            ],
        },
    ]
    result = extract_opzone.extract_from_envelopes(
        envelopes,
        "779",
        series_games,
        roster,
        maps=extract_opzone.load_maps(MAPS_PATH),
    )
    assert result["kills"] == []
    assert result["deaths"] == []
    assert result["stats"]["kills_out_of_bounds"] == 1
    assert result["stats"]["deaths_out_of_bounds"] == 1


def test_attach_pre_util_boundaries_team_filter_limit_and_order():
    game_id = "game-1"
    roster = {
        (game_id, "p1"): _roster_row("t1", "sova"),
        (game_id, "p2"): _roster_row("t2", "jett"),
        (game_id, "p3"): _roster_row("t1", "omen"),
    }
    stats = {"deaths_with_pre_util": 0}

    death_one = {
        "_game_id": game_id,
        "_death_epoch": _epoch(100.0),
        "_team_id": "t2",
        "pre_util": [],
    }
    casts_one = [
        (_epoch(94.9), game_id, "p1", "too-old"),
        (_epoch(95.0), game_id, "p2", "same-team"),
        (_epoch(95.0), game_id, "p1", "five-seconds"),
        (_epoch(100.1), game_id, "p3", "after-death"),
    ]
    extract_opzone._attach_pre_util([death_one], casts_one, roster, stats)
    assert death_one["pre_util"] == [
        {"ability": "five-seconds", "agent": "sova", "dt_s": 5.0}
    ]

    death_two = {
        "_game_id": game_id,
        "_death_epoch": _epoch(200.0),
        "_team_id": "t2",
        "pre_util": [],
    }
    casts_two = [
        (_epoch(196.0), game_id, "p1", "four"),
        (_epoch(199.0), game_id, "p1", "three"),
        (_epoch(199.5), game_id, "p3", "two-half"),
        (_epoch(200.0), game_id, "p2", "same-team-zero"),
        (_epoch(200.0), game_id, "p3", "zero"),
        (_epoch(200.1), game_id, "p3", "after"),
    ]
    extract_opzone._attach_pre_util([death_two], casts_two, roster, stats)
    assert death_two["pre_util"] == [
        {"ability": "zero", "agent": "omen", "dt_s": 0.0},
        {"ability": "two-half", "agent": "omen", "dt_s": 0.5},
        {"ability": "three", "agent": "sova", "dt_s": 1.0},
    ]
    assert len(death_two["pre_util"]) == 3
    assert stats["deaths_with_pre_util"] == 2


def test_build_bundle_encodes_compact_rows():
    kill = {
        "series_id": "1",
        "round_id": "round-2",
        "clock_s": 12.3,
        "map": "split",
        "side": "attack",
        "team_id": "t1",
        "player": "Alpha",
        "agent": "sova",
        "op_x": 10,
        "op_y": -20,
        "vic_x": 30,
        "vic_y": -40,
    }
    death = {
        "series_id": "1",
        "round_id": "round-2",
        "clock_s": 14.5,
        "map": "split",
        "side": "defense",
        "team_id": "t2",
        "player": "Bravo",
        "agent": "jett",
        "x": 50,
        "y": -60,
        "killer_weapon": "vandal",
        "pre_util": [
            {"ability": "shock-bolt", "agent": "sova", "dt_s": 1.0}
        ],
    }
    teams = [{"id": "79", "name": "Cloud9", "is_gc": False}]
    bundle = extract_opzone.build_bundle(
        [kill],
        [death],
        teams,
        series_count=1,
        games_count=2,
        generated_at="2026-01-01T00:00:00Z",
    )
    assert list(bundle) == ["meta", "teams", "field_order", "kills", "deaths"]
    assert bundle["field_order"] == {
        "kills": PRD_KILL_FIELDS,
        "deaths": PRD_DEATH_FIELDS,
    }
    assert bundle["meta"] == {
        "generated_at": "2026-01-01T00:00:00Z",
        "series_count": 1,
        "games_count": 2,
        "op_kills_count": 1,
        "op_deaths_count": 1,
    }
    assert bundle["kills"] == [
        ["1", "round-2", 12.3, "split", "attack", "t1", "Alpha", "sova", 10, -20, 30, -40]
    ]
    assert bundle["deaths"] == [
        [
            "1",
            "round-2",
            14.5,
            "split",
            "defense",
            "t2",
            "Bravo",
            "jett",
            50,
            -60,
            "vandal",
            [{"ability": "shock-bolt", "agent": "sova", "dt_s": 1.0}],
        ]
    ]
    maps = {
        "split": {
            "x_multiplier": 7.8e-05,
            "y_multiplier": -7.8e-05,
            "x_scalar_to_add": 0.842188,
            "y_scalar_to_add": 0.697578,
        }
    }
    assert extract_opzone.validate_bundle(bundle, maps) == []


def test_saved_bundle_schema_counts_and_calibration():
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    maps = extract_opzone.load_maps(MAPS_PATH)
    assert list(bundle) == ["meta", "teams", "field_order", "kills", "deaths"]
    assert bundle["field_order"] == {
        "kills": PRD_KILL_FIELDS,
        "deaths": PRD_DEATH_FIELDS,
    }
    assert extract_opzone.validate_bundle(bundle, maps) == []
    assert BUNDLE_PATH.stat().st_size <= extract_opzone.MAX_BUNDLE_BYTES

    meta = bundle["meta"]
    assert set(meta) == {
        "generated_at",
        "series_count",
        "games_count",
        "op_kills_count",
        "op_deaths_count",
    }
    assert meta["generated_at"].endswith("Z")
    datetime.fromisoformat(meta["generated_at"].replace("Z", "+00:00"))
    assert meta["series_count"] == 817
    assert meta["games_count"] == 1983
    assert meta["op_kills_count"] == len(bundle["kills"]) > 1000
    assert meta["op_deaths_count"] == len(bundle["deaths"]) > 100
    assert len(maps) == 13
    assert len(bundle["teams"]) == 160

    inside, total = extract_opzone.calibration_coverage(bundle, maps)
    assert total == 2 * len(bundle["kills"]) + len(bundle["deaths"])
    assert inside == total
    assert calibration_check.check(bundle, maps) == (total, total)

    teams = {team["name"]: team for team in bundle["teams"]}
    assert "Cloud9" in teams and "Cloud9 GC" in teams
    assert teams["Cloud9 GC"]["is_gc"] is True
    assert teams["Cloud9"]["is_gc"] is False

    for row in bundle["kills"]:
        assert isinstance(row, list) and len(row) == 12
        for field in ("series_id", "round_id", "map", "team_id", "player", "agent"):
            value = row[KILL_INDEX[field]]
            assert isinstance(value, str) and value
        assert row[KILL_INDEX["side"]] in ("attack", "defense")
        clock_s = row[KILL_INDEX["clock_s"]]
        assert isinstance(clock_s, (int, float)) and not isinstance(clock_s, bool)
        assert clock_s >= 0
        assert abs(clock_s - round(clock_s, 1)) <= 1e-9
        for field in ("op_x", "op_y", "vic_x", "vic_y"):
            value = row[KILL_INDEX[field]]
            assert isinstance(value, int) and not isinstance(value, bool)
        round_id = row[KILL_INDEX["round_id"]]
        assert round_id.startswith("round-") and round_id[6:].isdigit()

    deaths_with_pre_util = 0
    for row in bundle["deaths"]:
        assert isinstance(row, list) and len(row) == 12
        for field in ("series_id", "round_id", "map", "team_id", "player", "agent"):
            value = row[DEATH_INDEX[field]]
            assert isinstance(value, str) and value
        assert row[DEATH_INDEX["side"]] in ("attack", "defense")
        clock_s = row[DEATH_INDEX["clock_s"]]
        assert isinstance(clock_s, (int, float)) and not isinstance(clock_s, bool)
        assert clock_s >= 0
        assert abs(clock_s - round(clock_s, 1)) <= 1e-9
        for field in ("x", "y"):
            value = row[DEATH_INDEX[field]]
            assert isinstance(value, int) and not isinstance(value, bool)
        killer_weapon = row[DEATH_INDEX["killer_weapon"]]
        assert killer_weapon is None or (
            isinstance(killer_weapon, str) and killer_weapon
        )
        pre_util = row[DEATH_INDEX["pre_util"]]
        assert isinstance(pre_util, list) and len(pre_util) <= 3
        dts: list[float] = []
        for cast in pre_util:
            assert set(cast) == {"ability", "agent", "dt_s"}
            assert isinstance(cast["ability"], str) and cast["ability"]
            assert isinstance(cast["agent"], str) and cast["agent"]
            assert 0.0 <= cast["dt_s"] <= 5.0
            dts.append(cast["dt_s"])
        assert dts == sorted(dts)
        if pre_util:
            deaths_with_pre_util += 1
        round_id = row[DEATH_INDEX["round_id"]]
        assert round_id.startswith("round-") and round_id[6:].isdigit()
    assert deaths_with_pre_util > 0


def test_calibration_check_picks_examples_from_compact_rows():
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    maps = extract_opzone.load_maps(MAPS_PATH)
    examples = calibration_check.pick_examples(bundle, 3)
    assert len(examples) == 3
    assert len({record["map"] for record in examples}) == 3
    text = calibration_check._format_example(1, examples[0], maps)
    assert "near" in text
    assert examples[0]["player"]


def test_bundle_validator_rejects_bad_rows_and_types():
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    maps = extract_opzone.load_maps(MAPS_PATH)
    bad = copy.deepcopy(bundle)
    bad["kills"][0] = bad["kills"][0][:-1]
    bad["deaths"][0] = bad["deaths"][0] + [0]
    bad["kills"][1][KILL_INDEX["side"]] = "attacking"
    bad["kills"][2][KILL_INDEX["op_x"]] = 999999
    bad["kills"][3][KILL_INDEX["clock_s"]] = -0.1
    bad["kills"][4][KILL_INDEX["clock_s"]] = float("nan")
    bad["kills"][5][KILL_INDEX["op_x"]] = 10.5
    bad["kills"][6][KILL_INDEX["op_y"]] = True
    bad["deaths"][1][DEATH_INDEX["side"]] = "defending"
    bad["deaths"][2][DEATH_INDEX["clock_s"]] = float("inf")
    bad["deaths"][3][DEATH_INDEX["x"]] = "12"
    bad["meta"]["op_kills_count"] += 1
    errors = extract_opzone.validate_bundle(bad, maps)
    assert any("kills[0]" in error and "12 values" in error for error in errors)
    assert any("deaths[0]" in error and "12 values" in error for error in errors)
    assert any("side" in error for error in errors)
    assert any("outside [0, 1]" in error for error in errors)
    assert any("kills[3].clock_s" in error for error in errors)
    assert any("kills[4].clock_s" in error for error in errors)
    assert any("op_x/op_y must be integers" in error for error in errors)
    assert any("deaths[1].side" in error for error in errors)
    assert any("deaths[2].clock_s" in error for error in errors)
    assert any("deaths[3].x/y must be integers" in error for error in errors)
    assert any("op_kills_count" in error for error in errors)


def test_bundle_validator_rejects_bad_pre_util():
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    maps = extract_opzone.load_maps(MAPS_PATH)
    bad = copy.deepcopy(bundle)
    bad["deaths"][0][DEATH_INDEX["pre_util"]] = [
        {"ability": "a", "agent": "sova", "dt_s": 1.0},
        {"ability": "b", "agent": "sova", "dt_s": 2.0},
        {"ability": "c", "agent": "sova", "dt_s": 3.0},
        {"ability": "d", "agent": "sova", "dt_s": 4.0},
    ]
    bad["deaths"][1][DEATH_INDEX["pre_util"]] = [
        {"ability": "a", "agent": "sova", "dt_s": 5.5}
    ]
    bad["deaths"][2][DEATH_INDEX["pre_util"]] = [
        {"ability": "a", "agent": "sova", "dt_s": -0.1}
    ]
    bad["deaths"][3][DEATH_INDEX["pre_util"]] = [
        {"ability": "late", "agent": "sova", "dt_s": 2.0},
        {"ability": "early", "agent": "sova", "dt_s": 1.0},
    ]
    bad["deaths"][4][DEATH_INDEX["pre_util"]] = [
        {"ability": "a", "dt_s": 1.0}
    ]
    errors = extract_opzone.validate_bundle(bad, maps)
    assert any(
        "deaths[0].pre_util has more than 3 entries" in error for error in errors
    )
    assert any("deaths[1].pre_util[0].dt_s" in error for error in errors)
    assert any("deaths[2].pre_util[0].dt_s" in error for error in errors)
    assert any(
        "deaths[3].pre_util must be sorted by dt_s ascending" in error
        for error in errors
    )
    assert any(
        "deaths[4].pre_util[0] has the wrong fields" in error for error in errors
    )


def test_bundle_validator_rejects_bad_meta_and_field_order():
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))
    maps = extract_opzone.load_maps(MAPS_PATH)
    bad = copy.deepcopy(bundle)
    bad["meta"]["op_kills_count"] += 1
    bad["meta"]["op_deaths_count"] = "many"
    bad["meta"]["series_count"] = -5
    errors = extract_opzone.validate_bundle(bad, maps)
    assert any("op_kills_count" in error for error in errors)
    assert any("op_deaths_count" in error for error in errors)
    assert any("series_count" in error for error in errors)

    bad_order = copy.deepcopy(bundle)
    bad_order["field_order"]["kills"] = list(
        reversed(bad_order["field_order"]["kills"])
    )
    errors = extract_opzone.validate_bundle(bad_order, maps)
    assert any("field_order.kills" in error for error in errors)

    extra = copy.deepcopy(bundle)
    extra["extra"] = 1
    errors = extract_opzone.validate_bundle(extra, maps)
    assert any("exactly keys" in error for error in errors)
