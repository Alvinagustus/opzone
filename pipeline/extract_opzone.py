#!/usr/bin/env python3
"""Stream the GRID VALORANT corpus into the compact OpZone bundle."""
from __future__ import annotations

import argparse
import gzip
import math
import os
import sys
from bisect import bisect_left, bisect_right
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bundle_schema import (  # noqa: E402
    DEATH_KEYS,
    DEFAULT_MAPS,
    DEFAULT_OUT,
    KILL_KEYS,
    MAX_BUNDLE_BYTES,
    PRE_UTIL_LIMIT,
    PRE_UTIL_WINDOW_S,
    build_bundle,
    calibration_coverage,
    load_maps,
    point_within_minimap,
    require_map,
    serialize_bundle,
    validate_bundle,
)
from sources import (  # noqa: E402
    load_games,
    load_rosters,
    load_supplements,
    load_teams,
    parse_ts,
    read_envelopes,
    valid_games_by_series,
)

SIDE_MAP = {
    "attacker": "attack",
    "attack": "attack",
    "defender": "defense",
    "defense": "defense",
}
SKIPPED_KEYS = (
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


def _attach_pre_util(
    deaths: list[dict[str, Any]],
    casts: Sequence[tuple[float, str, str, str]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    stats: dict[str, int],
) -> None:
    """Attach up to PRE_UTIL_LIMIT recent opponent casts to each death.

    ``casts`` must be ordered by epoch, which ``load_supplements`` guarantees,
    so each per-game slice keeps that order without re-sorting.
    """
    if not deaths:
        return
    by_game: dict[str, list[tuple[float, str, str, str]]] = {}
    for cast in casts:
        by_game.setdefault(cast[1], []).append(cast)
    index: dict[str, tuple[list[float], list[tuple[float, str, str, str]]]] = {}
    for game_id, items in by_game.items():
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
        timestamp = parse_ts(envelope.get("occurredAt"))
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
                map_key = meta["map"]
                map_meta = require_map(maps, map_key)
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
                        point_within_minimap(op_x, op_y, map_meta)
                        and point_within_minimap(vic_x, vic_y, map_meta)
                    ):
                        stats["kills_out_of_bounds"] += 1
                    else:
                        kills.append(
                            {
                                "series_id": series_id,
                                "round_id": current_round,
                                "clock_s": clock_s,
                                "map": map_key,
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
                    elif not point_within_minimap(vic_x, vic_y, map_meta):
                        stats["deaths_out_of_bounds"] += 1
                    else:
                        deaths.append(
                            {
                                "series_id": series_id,
                                "round_id": current_round,
                                "clock_s": clock_s,
                                "map": map_key,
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
        read_envelopes(path), series_id, series_games, roster, casts, maps
    )


def _merge_stats(total: dict[str, int], part: Mapping[str, int]) -> None:
    for key, value in part.items():
        total[key] = total.get(key, 0) + int(value)


_WORKER: dict[str, Any] = {}


def _init_worker(data_dir: str, maps_path: str) -> None:
    _WORKER["data_dir"] = data_dir
    _WORKER["maps"] = load_maps(maps_path)
    _WORKER["by_series"] = valid_games_by_series(load_games(data_dir))
    _WORKER["roster"] = load_rosters(data_dir)


def _extract_series_guarded(
    data_dir: str | Path,
    series_id: str,
    series_games: Mapping[str, Mapping[str, Any]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    maps: Mapping[str, Mapping[str, Any]],
) -> tuple[str, dict[str, Any] | None, str | None]:
    try:
        result = extract_series(
            data_dir, series_id, series_games, roster, maps=maps
        )
        return series_id, result, None
    except Exception as exc:  # report per-series failures back to the parent
        return series_id, None, f"{type(exc).__name__}: {exc}"


def _worker_extract(series_id: str) -> tuple[str, dict[str, Any] | None, str | None]:
    return _extract_series_guarded(
        _WORKER["data_dir"],
        series_id,
        _WORKER["by_series"].get(series_id, {}),
        _WORKER["roster"],
        _WORKER["maps"],
    )


def iter_series_results(
    data_dir: Path,
    valid_series: Sequence[str],
    by_series: Mapping[str, Mapping[str, Mapping[str, Any]]],
    roster: Mapping[tuple[str, str], Mapping[str, Any]],
    workers: int,
    maps_path: str | Path = DEFAULT_MAPS,
) -> Iterable[tuple[str, dict[str, Any] | None, str | None]]:
    """Yield (series_id, result, error) for every selected series.

    Uses a process pool for more than one worker and more than one series,
    otherwise the same guarded extraction runs in-process.
    """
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
        yield _extract_series_guarded(
            data_dir,
            series_id,
            by_series.get(series_id, {}),
            roster,
            maps,
        )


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
    teams = load_teams(data_dir)
    roster = load_rosters(data_dir)
    by_series = valid_games_by_series(load_games(data_dir))

    valid_series = sorted(
        series_id
        for series_id in by_series
        if (data_dir / "val" / f"events_{series_id}_grid.jsonl.zst").exists()
    )
    games_count = sum(len(by_series[series_id]) for series_id in valid_series)

    all_kills: list[dict[str, Any]] = []
    all_deaths: list[dict[str, Any]] = []
    totals: dict[str, int] = {}
    failures: list[str] = []

    workers = max(1, args.workers)
    for index, (series_id, result, error) in enumerate(
        iter_series_results(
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
    print(
        "skipped: " + ", ".join(f"{key}={totals.get(key, 0)}" for key in SKIPPED_KEYS)
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
