#!/usr/bin/env python3
"""Stream the GRID VALORANT corpus into the compact OpZone bundle."""
from __future__ import annotations

import argparse
import csv
import gzip
import json
import math
import os
import sys
from bisect import bisect_left, bisect_right
from collections import defaultdict
from compression import zstd
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence, TypeGuard

sys.path.insert(0, str(Path(__file__).resolve().parent))
from geometry import game_to_minimap  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = REPO_ROOT / "app" / "public" / "data" / "opzone_bundle.json"
DEFAULT_MAPS = REPO_ROOT / "app" / "public" / "data" / "maps.json"

PRE_UTIL_WINDOW_S = 5.0
PRE_UTIL_LIMIT = 3
MAX_BUNDLE_BYTES = 2_000_000

SIDE_MAP = {
    "attacker": "attack",
    "attack": "attack",
    "defender": "defense",
    "defense": "defense",
}
KILL_KEYS = (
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
)
DEATH_KEYS = (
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
)
PRE_UTIL_KEYS = ("ability", "agent", "dt_s")
_NEEDLES = (
    "player-killed-player",
    "round-ended-freezetime",
    "game-started-round",
    "grid-started-feed",
    "series-!started-game",
)


def _parse_ts(value: str | None) -> float | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _normalize_side(value: str | None) -> str | None:
    return SIDE_MAP.get((value or "").strip().lower())


def _position(state: Mapping[str, Any]) -> tuple[float, float] | None:
    position = (state.get("game") or {}).get("position")
    if not isinstance(position, Mapping):
        return None
    x = position.get("x")
    y = position.get("y")
    if x is None or y is None:
        return None
    try:
        x = float(x)
        y = float(y)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(x) and math.isfinite(y)):
        return None
    return x, y


def _within_minimap(
    x: int, y: int, map_meta: Mapping[str, Any] | None
) -> bool:
    if map_meta is None:
        return True
    u, v = game_to_minimap(float(x), float(y), map_meta)
    return 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0


def _weapon_kills(actor_event: Mapping[str, Any]) -> Mapping[str, Any]:
    """Return per-kill weapon deltas; cumulative state is never a fallback."""
    delta_round = (actor_event.get("stateDelta") or {}).get("round") or {}
    weapon_kills = delta_round.get("weaponKills")
    return weapon_kills if isinstance(weapon_kills, Mapping) else {}


def _weapon_name(weapon_kills: Mapping[str, Any]) -> str | None:
    if not weapon_kills:
        return None
    if len(weapon_kills) == 1:
        return str(next(iter(weapon_kills)))
    if "operator" in weapon_kills:
        return "operator"
    return sorted(str(name) for name in weapon_kills)[0]


def load_games(data_dir: str | Path) -> dict[str, dict[str, Any]]:
    """Read VALORANT game metadata keyed by game id."""
    games: dict[str, dict[str, Any]] = {}
    with open(
        Path(data_dir) / "meta" / "games.csv", newline="", encoding="utf-8"
    ) as handle:
        for row in csv.DictReader(handle):
            if row["title"] != "val":
                continue
            games[row["game_id"]] = {
                "series_id": row["series_id"],
                "map": (row.get("map") or "").strip().lower(),
                "valid": row.get("session_valid") == "True",
            }
    return games


def load_teams(data_dir: str | Path) -> list[dict[str, Any]]:
    """Read VALORANT teams with a Game Changers flag from event names."""
    teams: list[dict[str, Any]] = []
    with open(
        Path(data_dir) / "meta" / "teams.csv", newline="", encoding="utf-8"
    ) as handle:
        for row in csv.DictReader(handle):
            if row["title"] != "val":
                continue
            events = (row.get("events") or "").lower()
            teams.append(
                {
                    "id": row["team_id"],
                    "name": row["name"],
                    "is_gc": "game changers" in events,
                }
            )
    teams.sort(key=lambda team: (team["name"].lower(), team["id"]))
    return teams


def load_rosters(data_dir: str | Path) -> dict[tuple[str, str], dict[str, str | None]]:
    """Map (game_id, player_id) to the player's team and agent for that game."""
    roster: dict[tuple[str, str], dict[str, str | None]] = {}
    with open(
        Path(data_dir) / "meta" / "rosters.csv", newline="", encoding="utf-8"
    ) as handle:
        for row in csv.DictReader(handle):
            if row["title"] != "val":
                continue
            agent = (row.get("character_name") or "").strip().lower() or None
            roster[(row["game_id"], row["player_id"])] = {
                "team_id": row["team_id"],
                "agent": agent,
            }
    return roster


def load_supplements(data_dir: str | Path, series_id: str) -> list[tuple[float, str, str, str]]:
    """Usable ability casts for one series: (epoch, game_id, player_id, ability)."""
    path = Path(data_dir) / "val-ability-supplements" / f"{series_id}.jsonl.zst"
    if not path.exists():
        return []
    casts: list[tuple[float, str, str, str]] = []
    with zstd.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            row = json.loads(line)
            if not row.get("in_grid") or row.get("quality") != "ok":
                continue
            epoch = _parse_ts(row.get("occurred_at"))
            game_id = row.get("game_id")
            player_id = row.get("player_id")
            ability = row.get("ability")
            if epoch is None or not game_id or not player_id or not ability:
                continue
            casts.append((epoch, str(game_id), str(player_id), str(ability)))
    casts.sort(key=lambda item: item[0])
    return casts


def _attach_pre_util(
    deaths: list[dict[str, Any]],
    casts: Sequence[tuple[float, str, str, str]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    stats: dict[str, int],
) -> None:
    if not deaths:
        return
    by_game: dict[str, list[tuple[float, str, str, str]]] = defaultdict(list)
    for cast in casts:
        by_game[cast[1]].append(cast)
    index: dict[str, tuple[list[float], list[tuple[float, str, str, str]]]] = {}
    for game_id, items in by_game.items():
        items.sort(key=lambda item: item[0])
        index[game_id] = ([item[0] for item in items], items)

    for death in deaths:
        death["pre_util"] = []
        entry = index.get(death["_game_id"])
        if not entry:
            stats["deaths_without_supplement"] += 1
            continue
        times, items = entry
        death_epoch = death["_death_epoch"]
        lo = bisect_left(times, death_epoch - PRE_UTIL_WINDOW_S - 1e-9)
        hi = bisect_right(times, death_epoch + 1e-9)
        chosen: list[dict[str, Any]] = []
        for position in range(hi - 1, lo - 1, -1):
            cast_epoch, _, player_id, ability = items[position]
            caster = roster.get((death["_game_id"], player_id))
            if not caster or caster.get("team_id") == death["_team_id"]:
                continue
            diff = death_epoch - cast_epoch
            if diff < 0 or diff > PRE_UTIL_WINDOW_S + 1e-9:
                continue
            chosen.append(
                {
                    "ability": ability,
                    "agent": (caster.get("agent") or "unknown").lower(),
                    "dt_s": round(diff, 1),
                }
            )
            if len(chosen) >= PRE_UTIL_LIMIT:
                break
        death["pre_util"] = chosen
        if chosen:
            stats["deaths_with_pre_util"] += 1


def extract_from_envelopes(
    envelopes: Iterable[Mapping[str, Any]],
    series_id: str,
    series_games: Mapping[str, Mapping[str, Any]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    casts: Sequence[tuple[float, str, str, str]] = (),
    maps: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Extract final Operator kills and deaths from one series' envelopes."""
    if maps is None:
        maps = load_maps()
    kills: list[dict[str, Any]] = []
    deaths: list[dict[str, Any]] = []
    dropped_games: set[str] = set()
    stats: dict[str, int] = defaultdict(int)

    feed_count = 0
    session = 1
    current_game: str | None = None
    current_round: str | None = None
    round_start_epoch: float | None = None
    round_players: dict[str, dict[str, Any]] = {}

    for envelope in envelopes:
        timestamp = _parse_ts(envelope.get("occurredAt"))
        for event in envelope.get("events") or []:
            kind = event.get("type") or ""

            if kind == "grid-started-feed":
                feed_count += 1
                session = feed_count
                current_game = None
                current_round = None
                round_start_epoch = None
                round_players = {}
            elif kind == "series-!started-game":
                target = event.get("target") or {}
                game_id = target.get("id")
                if game_id:
                    dropped_games.add(str(game_id))
            elif kind == "game-started-round":
                current_game = (event.get("actor") or {}).get("id")
                current_round = (event.get("target") or {}).get("id")
                round_start_epoch = None
                round_players = {}
            elif kind == "round-ended-freezetime":
                if current_game is None or current_round is None:
                    stats["freeze_without_round"] += 1
                    continue
                if timestamp is None:
                    stats["freeze_bad_timestamp"] += 1
                    continue
                round_start_epoch = timestamp
                round_players = {}
                meta = series_games.get(current_game)
                if not meta or not meta.get("valid"):
                    continue
                state = event.get("seriesState") or {}
                game_states = state.get("games") or []
                game_state = next(
                    (game for game in game_states if game.get("id") == current_game),
                    None,
                )
                if game_state is None and len(game_states) == 1:
                    game_state = game_states[0]
                if game_state is None:
                    stats["freeze_without_game_state"] += 1
                    continue
                for team in game_state.get("teams") or []:
                    team_id = team.get("id")
                    team_side = team.get("side")
                    for player in team.get("players") or []:
                        player_id = player.get("id")
                        if not player_id:
                            continue
                        roster_row = roster.get((current_game, str(player_id))) or {}
                        agent = (
                            (player.get("character") or {}).get("name")
                            or roster_row.get("agent")
                            or ""
                        )
                        items = (player.get("inventory") or {}).get("items") or []
                        has_operator = any(
                            isinstance(item, Mapping) and item.get("id") == "operator"
                            for item in items
                        )
                        round_players[str(player_id)] = {
                            "name": player.get("name"),
                            "team_id": team_id or roster_row.get("team_id"),
                            "side": team_side,
                            "agent": str(agent).lower(),
                            "has_op": has_operator,
                        }
                stats["rounds_with_roster"] += 1
            elif kind == "player-killed-player":
                if current_game is None:
                    stats["kills_without_game"] += 1
                    continue
                meta = series_games.get(current_game)
                if not meta or not meta.get("valid"):
                    continue
                stats["kills_total"] += 1
                if current_round is None:
                    stats["kills_without_round"] += 1
                    continue
                if round_start_epoch is None or timestamp is None:
                    stats["kills_without_freeze_end"] += 1
                    continue
                clock_s = round(timestamp - round_start_epoch, 1)
                if clock_s < 0:
                    stats["kills_bad_clock"] += 1
                    continue

                actor_event = event.get("actor") or {}
                target_event = event.get("target") or {}
                actor_state = actor_event.get("state") or {}
                target_state = target_event.get("state") or {}
                actor_id = actor_event.get("id") or actor_state.get("id")
                target_id = target_event.get("id") or target_state.get("id")
                actor_info = round_players.get(str(actor_id)) or {}
                target_info = round_players.get(str(target_id)) or {}

                actor_team = actor_state.get("teamId") or actor_info.get("team_id")
                target_team = target_state.get("teamId") or target_info.get("team_id")
                if actor_team and target_team and actor_team == target_team:
                    stats["kills_same_team"] += 1
                    continue
                actor_side = _normalize_side(
                    actor_state.get("side") or actor_info.get("side")
                )
                target_side = _normalize_side(
                    target_state.get("side") or target_info.get("side")
                )
                actor_name = actor_state.get("name") or actor_info.get("name")
                target_name = target_state.get("name") or target_info.get("name")
                actor_pos = _position(actor_state)
                target_pos = _position(target_state)
                if actor_pos is None or target_pos is None:
                    stats["kills_missing_position"] += 1
                    continue
                map_meta = maps.get(meta["map"])
                op_x = int(round(actor_pos[0]))
                op_y = int(round(actor_pos[1]))
                vic_x = int(round(target_pos[0]))
                vic_y = int(round(target_pos[1]))

                actor_roster = roster.get((current_game, str(actor_id))) or {}
                target_roster = roster.get((current_game, str(target_id))) or {}
                actor_agent = str(
                    actor_info.get("agent") or actor_roster.get("agent") or ""
                ).lower()
                target_agent = str(
                    target_info.get("agent") or target_roster.get("agent") or ""
                ).lower()

                weapon_kills = _weapon_kills(actor_event)
                if len(weapon_kills) > 1:
                    stats["kills_multi_weapon"] += 1
                weapon = _weapon_name(weapon_kills)

                if "operator" in weapon_kills:
                    if not (actor_name and actor_team and actor_side and actor_agent):
                        stats["kills_missing_identity"] += 1
                    elif not (
                        _within_minimap(op_x, op_y, map_meta)
                        and _within_minimap(vic_x, vic_y, map_meta)
                    ):
                        stats["kills_out_of_bounds"] += 1
                    else:
                        kills.append(
                            {
                                "series_id": series_id,
                                "round_id": current_round,
                                "clock_s": clock_s,
                                "map": meta["map"],
                                "side": actor_side,
                                "team_id": actor_team,
                                "player": actor_name,
                                "agent": actor_agent,
                                "op_x": op_x,
                                "op_y": op_y,
                                "vic_x": vic_x,
                                "vic_y": vic_y,
                                "_session": session,
                                "_game_id": current_game,
                            }
                        )
                        stats["op_kills"] += 1

                if target_info.get("has_op"):
                    if not (target_name and target_team and target_side and target_agent):
                        stats["kills_missing_identity"] += 1
                    elif not _within_minimap(vic_x, vic_y, map_meta):
                        stats["deaths_out_of_bounds"] += 1
                    else:
                        deaths.append(
                            {
                                "series_id": series_id,
                                "round_id": current_round,
                                "clock_s": clock_s,
                                "map": meta["map"],
                                "side": target_side,
                                "team_id": target_team,
                                "player": target_name,
                                "agent": target_agent,
                                "x": vic_x,
                                "y": vic_y,
                                "killer_weapon": weapon,
                                "pre_util": [],
                                "_death_epoch": timestamp,
                                "_session": session,
                                "_game_id": current_game,
                                "_team_id": target_team,
                            }
                        )
                        stats["op_deaths"] += 1

    kept_kills: list[dict[str, Any]] = []
    for record in kills:
        if record["_game_id"] in dropped_games:
            stats["dropped_kills"] += 1
        else:
            kept_kills.append(record)
    kept_deaths: list[dict[str, Any]] = []
    for record in deaths:
        if record["_game_id"] in dropped_games:
            stats["dropped_deaths"] += 1
        else:
            kept_deaths.append(record)

    if feed_count > 1:
        for record in kept_kills + kept_deaths:
            record["round_id"] = f"{record['_session']}:{record['round_id']}"

    _attach_pre_util(kept_deaths, casts, roster, stats)

    public_kills = [
        {key: record[key] for key in KILL_KEYS} for record in kept_kills
    ]
    public_deaths = [
        {key: record[key] for key in DEATH_KEYS} for record in kept_deaths
    ]
    return {"kills": public_kills, "deaths": public_deaths, "stats": dict(stats)}


def _read_envelopes(path: Path) -> Iterable[dict[str, Any]]:
    with zstd.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            if not any(needle in line for needle in _NEEDLES):
                continue
            yield json.loads(line)


def extract_series(
    data_dir: str | Path,
    series_id: str,
    series_games: Mapping[str, Mapping[str, Any]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    maps: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    path = Path(data_dir) / "val" / f"events_{series_id}_grid.jsonl.zst"
    if not path.exists():
        raise FileNotFoundError(path)
    if maps is None:
        maps = load_maps()
    casts = load_supplements(data_dir, series_id)
    return extract_from_envelopes(
        _read_envelopes(path), series_id, series_games, roster, casts, maps
    )


def _round_sort_key(round_id: str) -> tuple[int, int]:
    prefix, separator, suffix = round_id.rpartition(":")
    if not separator:
        suffix = round_id
        prefix = ""
    try:
        session = int(prefix) if prefix else 0
    except ValueError:
        session = 0
    if suffix.startswith("round-"):
        try:
            number = int(suffix[6:])
        except ValueError:
            number = 0
    else:
        number = 0
    return session, number


def _record_sort_key(record: Mapping[str, Any]) -> tuple[Any, ...]:
    session, round_number = _round_sort_key(record["round_id"])
    return (
        record["series_id"],
        record["map"],
        session,
        round_number,
        record["clock_s"],
        record["team_id"],
        record["player"],
    )


def _encode_rows(
    records: Iterable[Mapping[str, Any]], keys: Sequence[str]
) -> list[list[Any]]:
    return [[record[key] for key in keys] for record in records]


def build_bundle(
    kills: list[dict[str, Any]],
    deaths: list[dict[str, Any]],
    teams: list[dict[str, Any]],
    series_count: int,
    games_count: int,
    generated_at: str | None = None,
) -> dict[str, Any]:
    """Assemble the sorted compact bundle with meta counts."""
    kills = sorted(kills, key=_record_sort_key)
    deaths = sorted(deaths, key=_record_sort_key)
    if generated_at is None:
        generated_at = (
            datetime.now(timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        )
    return {
        "meta": {
            "generated_at": generated_at,
            "series_count": series_count,
            "games_count": games_count,
            "op_kills_count": len(kills),
            "op_deaths_count": len(deaths),
        },
        "teams": teams,
        "field_order": {"kills": list(KILL_KEYS), "deaths": list(DEATH_KEYS)},
        "kills": _encode_rows(kills, KILL_KEYS),
        "deaths": _encode_rows(deaths, DEATH_KEYS),
    }


def serialize_bundle(bundle: Mapping[str, Any]) -> str:
    return (
        json.dumps(
            bundle,
            separators=(",", ":"),
            ensure_ascii=True,
            allow_nan=False,
        )
        + "\n"
    )


def load_maps(path: str | Path = DEFAULT_MAPS) -> dict[str, dict[str, Any]]:
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    return {str(meta["key"]): meta for meta in payload["maps"]}


def _is_number(value: Any) -> TypeGuard[int | float]:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _is_int(value: Any) -> TypeGuard[int]:
    return isinstance(value, int) and not isinstance(value, bool)


def calibration_coverage(
    bundle: Mapping[str, Any], maps: Mapping[str, Mapping[str, Any]]
) -> tuple[int, int]:
    """Count bundle points whose minimap (u, v) lands inside [0, 1]."""
    inside = 0
    total = 0
    for row in bundle.get("kills") or []:
        if not isinstance(row, (list, tuple)) or len(row) != len(KILL_KEYS):
            continue
        record = dict(zip(KILL_KEYS, row))
        map_meta = maps.get(record["map"])
        if map_meta is None:
            continue
        for x_key, y_key in (("op_x", "op_y"), ("vic_x", "vic_y")):
            total += 1
            u, v = game_to_minimap(
                float(record[x_key]), float(record[y_key]), map_meta
            )
            if 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0:
                inside += 1
    for row in bundle.get("deaths") or []:
        if not isinstance(row, (list, tuple)) or len(row) != len(DEATH_KEYS):
            continue
        record = dict(zip(DEATH_KEYS, row))
        map_meta = maps.get(record["map"])
        if map_meta is None:
            continue
        total += 1
        u, v = game_to_minimap(float(record["x"]), float(record["y"]), map_meta)
        if 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0:
            inside += 1
    return inside, total


TOP_LEVEL_KEYS = ("meta", "teams", "field_order", "kills", "deaths")
EXPECTED_FIELD_ORDER = {
    "kills": list(KILL_KEYS),
    "deaths": list(DEATH_KEYS),
}


def validate_bundle(
    bundle: Mapping[str, Any], maps: Mapping[str, Mapping[str, Any]]
) -> list[str]:
    """Return schema, count, and calibration errors for a compact bundle."""
    errors: list[str] = []

    def fail(message: str) -> None:
        if len(errors) < 25:
            errors.append(message)

    if not isinstance(bundle, Mapping):
        return ["bundle must be an object"]
    if set(bundle.keys()) != set(TOP_LEVEL_KEYS):
        fail("bundle must have exactly keys " + ", ".join(TOP_LEVEL_KEYS))

    meta = bundle.get("meta")
    if not isinstance(meta, Mapping):
        fail("meta must be an object")
        meta = {}
    for key in (
        "generated_at",
        "series_count",
        "games_count",
        "op_kills_count",
        "op_deaths_count",
    ):
        if key not in meta:
            fail(f"meta.{key} missing")
    generated_at = meta.get("generated_at")
    if not isinstance(generated_at, str) or not generated_at:
        fail("meta.generated_at must be a non-empty string")
    else:
        try:
            parsed_generated = datetime.fromisoformat(
                generated_at.replace("Z", "+00:00")
            )
        except ValueError:
            fail("meta.generated_at must be an ISO UTC timestamp")
        else:
            if (
                parsed_generated.tzinfo is None
                or parsed_generated.utcoffset() != timezone.utc.utcoffset(None)
            ):
                fail("meta.generated_at must be an ISO UTC timestamp")
    for key in ("series_count", "games_count", "op_kills_count", "op_deaths_count"):
        value = meta.get(key)
        if not _is_int(value) or value < 0:
            fail(f"meta.{key} must be a non-negative integer")

    field_order = bundle.get("field_order")
    if not isinstance(field_order, Mapping):
        fail("field_order must be an object")
    else:
        if set(field_order.keys()) != set(EXPECTED_FIELD_ORDER):
            fail("field_order must have exactly keys kills, deaths")
        if field_order.get("kills") != list(KILL_KEYS):
            fail("field_order.kills must match the PRD kill field order")
        if field_order.get("deaths") != list(DEATH_KEYS):
            fail("field_order.deaths must match the PRD death field order")

    kills = bundle.get("kills")
    deaths = bundle.get("deaths")
    teams = bundle.get("teams")
    if not isinstance(kills, list):
        fail("kills must be a list")
        kills = []
    if not isinstance(deaths, list):
        fail("deaths must be a list")
        deaths = []
    if not isinstance(teams, list) or not teams:
        fail("teams must be a non-empty list")
        teams = []
    if meta.get("op_kills_count") != len(kills):
        fail("meta.op_kills_count does not match len(kills)")
    if meta.get("op_deaths_count") != len(deaths):
        fail("meta.op_deaths_count does not match len(deaths)")

    team_ids: set[str] = set()
    for index, team in enumerate(teams):
        if not isinstance(team, Mapping) or set(team) != {"id", "name", "is_gc"}:
            fail(f"teams[{index}] has the wrong fields")
            continue
        team_id = team.get("id")
        if not isinstance(team_id, str) or not team_id:
            fail(f"teams[{index}].id must be a non-empty string")
        elif team_id in team_ids:
            fail(f"duplicate team id {team_id}")
        else:
            team_ids.add(team_id)
        if not isinstance(team.get("name"), str) or not team.get("name"):
            fail(f"teams[{index}].name must be a non-empty string")
        if not isinstance(team.get("is_gc"), bool):
            fail(f"teams[{index}].is_gc must be a boolean")

    def check_text(record: Mapping[str, Any], label: str, field: str) -> None:
        if not isinstance(record.get(field), str) or not record.get(field):
            fail(f"{label}.{field} must be a non-empty string")

    def check_clock(record: Mapping[str, Any], label: str) -> None:
        value = record.get("clock_s")
        if not _is_number(value) or float(value) < 0:
            fail(f"{label}.clock_s must be a non-negative finite number")
            return
        if abs(float(value) - round(float(value), 1)) > 1e-9:
            fail(f"{label}.clock_s must have at most one decimal place")

    def check_point(
        record: Mapping[str, Any],
        label: str,
        x_key: str,
        y_key: str,
        map_meta: Mapping[str, Any] | None,
    ) -> None:
        x = record.get(x_key)
        y = record.get(y_key)
        if not _is_int(x) or not _is_int(y):
            fail(f"{label}.{x_key}/{y_key} must be integers")
            return
        if map_meta is None:
            return
        u, v = game_to_minimap(float(x), float(y), map_meta)
        if not (0.0 <= u <= 1.0 and 0.0 <= v <= 1.0):
            fail(f"{label} maps outside [0, 1]: ({u:.4f}, {v:.4f})")

    for index, row in enumerate(kills):
        label = f"kills[{index}]"
        if not isinstance(row, list):
            fail(f"{label} must be a list of {len(KILL_KEYS)} values")
            continue
        if len(row) != len(KILL_KEYS):
            fail(f"{label} must have {len(KILL_KEYS)} values")
            continue
        record = dict(zip(KILL_KEYS, row))
        for field in ("series_id", "round_id", "map", "team_id", "player", "agent"):
            check_text(record, label, field)
        if record.get("side") not in ("attack", "defense"):
            fail(f"{label}.side must be attack or defense")
        check_clock(record, label)
        map_key = record.get("map")
        map_meta = maps.get(map_key) if isinstance(map_key, str) else None
        if map_meta is None:
            fail(f"{label}.map {map_key!r} is not in maps.json")
        check_point(record, label, "op_x", "op_y", map_meta)
        check_point(record, label, "vic_x", "vic_y", map_meta)

    for index, row in enumerate(deaths):
        label = f"deaths[{index}]"
        if not isinstance(row, list):
            fail(f"{label} must be a list of {len(DEATH_KEYS)} values")
            continue
        if len(row) != len(DEATH_KEYS):
            fail(f"{label} must have {len(DEATH_KEYS)} values")
            continue
        record = dict(zip(DEATH_KEYS, row))
        for field in ("series_id", "round_id", "map", "team_id", "player", "agent"):
            check_text(record, label, field)
        if record.get("side") not in ("attack", "defense"):
            fail(f"{label}.side must be attack or defense")
        check_clock(record, label)
        weapon = record.get("killer_weapon")
        if weapon is not None and (not isinstance(weapon, str) or not weapon):
            fail(f"{label}.killer_weapon must be null or a non-empty string")
        map_key = record.get("map")
        map_meta = maps.get(map_key) if isinstance(map_key, str) else None
        if map_meta is None:
            fail(f"{label}.map {map_key!r} is not in maps.json")
        check_point(record, label, "x", "y", map_meta)
        pre_util = record.get("pre_util")
        if not isinstance(pre_util, list):
            fail(f"{label}.pre_util must be a list")
            continue
        if len(pre_util) > PRE_UTIL_LIMIT:
            fail(f"{label}.pre_util has more than {PRE_UTIL_LIMIT} entries")
        previous_dt: float | None = None
        for cast_index, cast in enumerate(pre_util):
            cast_label = f"{label}.pre_util[{cast_index}]"
            if not isinstance(cast, Mapping) or set(cast) != set(PRE_UTIL_KEYS):
                fail(f"{cast_label} has the wrong fields")
                continue
            if not isinstance(cast.get("ability"), str) or not cast.get("ability"):
                fail(f"{cast_label}.ability must be a non-empty string")
            if not isinstance(cast.get("agent"), str) or not cast.get("agent"):
                fail(f"{cast_label}.agent must be a non-empty string")
            dt_s = cast.get("dt_s")
            if not _is_number(dt_s) or not (0.0 <= float(dt_s) <= PRE_UTIL_WINDOW_S):
                fail(f"{cast_label}.dt_s must be within [0, 5]")
                continue
            dt_value = float(dt_s)
            if previous_dt is not None and dt_value + 1e-9 < previous_dt:
                fail(f"{label}.pre_util must be sorted by dt_s ascending")
            previous_dt = dt_value

    return errors


def _merge_stats(total: dict[str, int], part: Mapping[str, int]) -> None:
    for key, value in part.items():
        total[key] = total.get(key, 0) + int(value)


_WORKER: dict[str, Any] = {}


def _init_worker(data_dir: str, maps_path: str) -> None:
    _WORKER["data_dir"] = data_dir
    _WORKER["maps"] = load_maps(maps_path)
    games = load_games(data_dir)
    by_series: dict[str, dict[str, Mapping[str, Any]]] = defaultdict(dict)
    for game_id, meta in games.items():
        if meta["valid"]:
            by_series[meta["series_id"]][game_id] = meta
    _WORKER["by_series"] = by_series
    _WORKER["roster"] = load_rosters(data_dir)


def _worker_extract(series_id: str) -> tuple[str, dict[str, Any] | None, str | None]:
    try:
        result = extract_series(
            _WORKER["data_dir"],
            series_id,
            _WORKER["by_series"].get(series_id, {}),
            _WORKER["roster"],
            maps=_WORKER["maps"],
        )
        return series_id, result, None
    except Exception as exc:  # report per-series failures back to the parent
        return series_id, None, f"{type(exc).__name__}: {exc}"


def _iter_results(
    data_dir: Path,
    valid_series: list[str],
    by_series: Mapping[str, Mapping[str, Mapping[str, Any]]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    workers: int,
    maps_path: str | Path = DEFAULT_MAPS,
) -> Iterable[tuple[str, dict[str, Any] | None, str | None]]:
    if workers > 1 and len(valid_series) > 1:
        with ProcessPoolExecutor(
            max_workers=workers,
            initializer=_init_worker,
            initargs=(str(data_dir), str(maps_path)),
        ) as pool:
            yield from pool.map(_worker_extract, valid_series, chunksize=1)
        return
    maps = load_maps(maps_path)
    for series_id in valid_series:
        valid_games = {
            game_id: game
            for game_id, game in by_series.get(series_id, {}).items()
            if game["valid"]
        }
        try:
            result = extract_series(
                data_dir, series_id, valid_games, roster, maps=maps
            )
            yield series_id, result, None
        except Exception as exc:
            yield series_id, None, f"{type(exc).__name__}: {exc}"


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Extract Operator kills and deaths from GRID data into the OpZone bundle."
    )
    parser.add_argument(
        "--data",
        default=os.environ.get("STL_DATA_DIR"),
        help="GRID data directory (defaults to $STL_DATA_DIR)",
    )
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--maps", default=str(DEFAULT_MAPS))
    parser.add_argument(
        "--workers",
        type=int,
        default=min(2, os.cpu_count() or 1),
        help="number of series workers (default: up to 2)",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.data:
        print("error: --data or STL_DATA_DIR is required", file=sys.stderr)
        return 2
    data_dir = Path(args.data)
    if not (data_dir / "meta" / "games.csv").exists():
        print(f"error: {data_dir} does not look like a GRID data directory", file=sys.stderr)
        return 2
    maps_path = Path(args.maps)
    if not maps_path.exists():
        print(
            f"error: {maps_path} is missing; run pipeline/fetch_maps.py first",
            file=sys.stderr,
        )
        return 2

    maps = load_maps(maps_path)
    games = load_games(data_dir)
    teams = load_teams(data_dir)
    roster = load_rosters(data_dir)

    by_series: dict[str, dict[str, Mapping[str, Any]]] = defaultdict(dict)
    for game_id, meta in games.items():
        by_series[meta["series_id"]][game_id] = meta

    valid_series = sorted(
        series_id
        for series_id, series_games in by_series.items()
        if any(game["valid"] for game in series_games.values())
        and (data_dir / "val" / f"events_{series_id}_grid.jsonl.zst").exists()
    )
    games_count = sum(
        1
        for series_id in valid_series
        for game in by_series[series_id].values()
        if game["valid"]
    )

    all_kills: list[dict[str, Any]] = []
    all_deaths: list[dict[str, Any]] = []
    totals: dict[str, int] = {}
    failures: list[str] = []

    workers = max(1, args.workers)
    for index, (series_id, result, error) in enumerate(
        _iter_results(
            data_dir,
            valid_series,
            by_series,
            roster,
            workers,
            maps_path=maps_path,
        ),
        start=1,
    ):
        if error is not None or result is None:
            failures.append(f"{series_id}: {error}")
            print(f"FAIL {failures[-1]}", file=sys.stderr)
            continue
        all_kills.extend(result["kills"])
        all_deaths.extend(result["deaths"])
        _merge_stats(totals, result["stats"])
        if index % 50 == 0 or index == len(valid_series):
            print(
                f"processed {index}/{len(valid_series)} series "
                f"(op_kills={len(all_kills)}, op_deaths={len(all_deaths)})",
                flush=True,
            )

    if failures:
        print(f"error: {len(failures)} series failed; bundle not written", file=sys.stderr)
        return 1

    bundle = build_bundle(
        all_kills,
        all_deaths,
        teams,
        series_count=len(valid_series),
        games_count=games_count,
    )
    errors = validate_bundle(bundle, maps)
    if errors:
        for error in errors:
            print(f"validation error: {error}", file=sys.stderr)
        return 1
    payload = serialize_bundle(bundle)
    raw_bytes = len(payload.encode("utf-8"))
    if raw_bytes > MAX_BUNDLE_BYTES:
        print(
            f"bundle is {raw_bytes} bytes, above the {MAX_BUNDLE_BYTES} byte cap",
            file=sys.stderr,
        )
        return 1
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(payload, encoding="utf-8")

    gzip_bytes = len(gzip.compress(payload.encode("utf-8"), compresslevel=9))
    inside, point_count = calibration_coverage(bundle, maps)
    team_names = {team["name"] for team in teams}
    print(
        f"corpus: {len(valid_series)} valid series, {games_count} valid games, "
        f"{len(maps)} calibrated maps, {len(teams)} teams"
    )
    print(
        "featured teams present: "
        + ", ".join(name for name in ("Cloud9", "Cloud9 GC") if name in team_names)
    )
    print(
        f"operator bundle: {len(all_kills)} op_kills, {len(all_deaths)} op_deaths, "
        f"{totals.get('deaths_with_pre_util', 0)} deaths_with_pre_util"
    )
    print(
        f"calibration: {inside}/{point_count} points inside [0,1] "
        f"({100.0 * inside / point_count:.2f}%)"
        if point_count
        else "calibration: no points"
    )
    print(
        f"wrote {out_path} ({raw_bytes} bytes raw, {gzip_bytes} bytes gzip)"
    )
    skipped_keys = (
        "kills_without_game",
        "kills_without_round",
        "kills_without_freeze_end",
        "kills_bad_clock",
        "kills_same_team",
        "kills_missing_position",
        "kills_missing_identity",
        "kills_multi_weapon",
        "kills_out_of_bounds",
        "deaths_out_of_bounds",
        "freeze_without_round",
        "freeze_bad_timestamp",
        "freeze_without_game_state",
        "dropped_kills",
        "dropped_deaths",
        "deaths_without_supplement",
    )
    print(
        "skipped: "
        + ", ".join(f"{key}={totals.get(key, 0)}" for key in skipped_keys)
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
