#!/usr/bin/env python3
"""Verify bundle coordinates against calibrated minimaps and print examples."""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any, Mapping

sys.path.insert(0, str(Path(__file__).resolve().parent))
from geometry import game_to_minimap  # noqa: E402
from extract_opzone import (  # noqa: E402
    DEATH_KEYS,
    DEFAULT_MAPS,
    DEFAULT_OUT,
    KILL_KEYS,
    load_maps,
    validate_bundle,
)


def _decoded(
    rows: Any, keys: tuple[str, ...]
) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for row in rows or []:
        if isinstance(row, (list, tuple)) and len(row) == len(keys):
            records.append(dict(zip(keys, row)))
    return records


def _nearest_callout(
    map_meta: Mapping[str, Any], u: float, v: float
) -> tuple[float, Mapping[str, Any]] | None:
    best: tuple[float, Mapping[str, Any]] | None = None
    for callout in map_meta.get("callouts") or []:
        distance = math.hypot(callout["u"] - u, callout["v"] - v)
        if best is None or distance < best[0]:
            best = (distance, callout)
    return best


def _callout_label(callout: Mapping[str, Any]) -> str:
    region = callout.get("region") or ""
    name = callout.get("name") or "?"
    return f"{name} ({region})" if region else name


def check(bundle: Mapping[str, Any], maps: Mapping[str, Mapping[str, Any]]) -> tuple[int, int]:
    """Return (inside, total) point counts for every kill and death point."""
    inside = 0
    total = 0
    for record in _decoded(bundle.get("kills"), KILL_KEYS):
        map_meta = maps[record["map"]]
        for x_key, y_key in (("op_x", "op_y"), ("vic_x", "vic_y")):
            total += 1
            u, v = game_to_minimap(record[x_key], record[y_key], map_meta)
            if 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0:
                inside += 1
    for record in _decoded(bundle.get("deaths"), DEATH_KEYS):
        map_meta = maps[record["map"]]
        total += 1
        u, v = game_to_minimap(record["x"], record["y"], map_meta)
        if 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0:
            inside += 1
    return inside, total


def pick_examples(
    bundle: Mapping[str, Any], count: int = 3
) -> list[Mapping[str, Any]]:
    """Pick first kills from distinct maps, then fill from any remaining kills."""
    kills = _decoded(bundle.get("kills"), KILL_KEYS)
    chosen: list[Mapping[str, Any]] = []
    chosen_ids: set[int] = set()
    seen_maps: set[str] = set()
    for record in kills:
        if record["map"] in seen_maps:
            continue
        seen_maps.add(record["map"])
        chosen.append(record)
        chosen_ids.add(id(record))
        if len(chosen) == count:
            return chosen
    for record in kills:
        if id(record) in chosen_ids:
            continue
        chosen.append(record)
        chosen_ids.add(id(record))
        if len(chosen) == count:
            break
    return chosen


def _format_example(
    index: int,
    record: Mapping[str, Any],
    maps: Mapping[str, Mapping[str, Any]],
) -> str:
    map_meta = maps[record["map"]]
    op_u, op_v = game_to_minimap(record["op_x"], record["op_y"], map_meta)
    vic_u, vic_v = game_to_minimap(record["vic_x"], record["vic_y"], map_meta)
    op_callout = _nearest_callout(map_meta, op_u, op_v)
    vic_callout = _nearest_callout(map_meta, vic_u, vic_v)
    op_label = (
        f"{_callout_label(op_callout[1])} d={op_callout[0]:.3f}"
        if op_callout
        else "no callouts"
    )
    vic_label = (
        f"{_callout_label(vic_callout[1])} d={vic_callout[0]:.3f}"
        if vic_callout
        else "no callouts"
    )
    return (
        f"example {index}: series {record['series_id']} {record['round_id']} "
        f"{record['map']} {record['side']} {record['player']} ({record['agent']}) "
        f"clock {record['clock_s']:.1f}s | "
        f"op=({op_u:.3f},{op_v:.3f}) near {op_label} | "
        f"victim=({vic_u:.3f},{vic_v:.3f}) near {vic_label}"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check OpZone bundle point calibration on minimap metadata."
    )
    parser.add_argument("--bundle", default=str(DEFAULT_OUT))
    parser.add_argument("--maps", default=str(DEFAULT_MAPS))
    args = parser.parse_args(argv)

    bundle_path = Path(args.bundle)
    maps_path = Path(args.maps)
    if not bundle_path.exists() or not maps_path.exists():
        print("error: bundle or maps.json is missing", file=sys.stderr)
        return 2
    bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    maps = load_maps(maps_path)
    errors = validate_bundle(bundle, maps)
    if errors:
        for error in errors:
            print(f"validation error: {error}", file=sys.stderr)
        return 1
    inside, total = check(bundle, maps)
    share = (100.0 * inside / total) if total else 0.0
    print(f"calibration: {inside}/{total} points inside [0,1] ({share:.2f}%)")
    for index, record in enumerate(pick_examples(bundle, 3), start=1):
        print(_format_example(index, record, maps))
    if total == 0:
        print("error: bundle has no points to check", file=sys.stderr)
        return 1
    return 0 if inside == total else 1


if __name__ == "__main__":
    raise SystemExit(main())
