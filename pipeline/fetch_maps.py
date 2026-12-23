#!/usr/bin/env python3
"""Fetch VALORANT minimap calibration metadata from valorant-api.com."""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from geometry import game_to_minimap  # noqa: E402

SOURCE_URL = "https://valorant-api.com/v1/maps"
DEFAULT_OUT = (
    Path(__file__).resolve().parents[1] / "app" / "public" / "data" / "maps.json"
)


def _fetch(source_url: str) -> list[dict[str, Any]]:
    request = urllib.request.Request(
        source_url,
        headers={"Accept": "application/json", "User-Agent": "OpZone/1.0"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"valorant-api returned HTTP {response.status}")
        payload = json.load(response)
    data = payload.get("data")
    if payload.get("status") != 200 or not isinstance(data, list):
        raise RuntimeError("valorant-api response does not contain a map list")
    return data


def build_maps_payload(
    raw_maps: list[dict[str, Any]], source_url: str = SOURCE_URL
) -> dict[str, Any]:
    """Keep tactical maps with a minimap and nonzero calibration scalars."""
    maps: list[dict[str, Any]] = []
    for raw in sorted(raw_maps, key=lambda item: item.get("displayName") or ""):
        name = raw.get("displayName")
        icon = raw.get("displayIcon")
        x_multiplier = raw.get("xMultiplier") or 0.0
        y_multiplier = raw.get("yMultiplier") or 0.0
        if not name or not icon or x_multiplier == 0 or y_multiplier == 0:
            continue
        entry: dict[str, Any] = {
            "uuid": raw.get("uuid"),
            "name": name,
            "key": name.strip().lower(),
            "map_url": raw.get("mapUrl"),
            "minimap_url": icon,
            "x_multiplier": x_multiplier,
            "y_multiplier": y_multiplier,
            "x_scalar_to_add": raw.get("xScalarToAdd") or 0.0,
            "y_scalar_to_add": raw.get("yScalarToAdd") or 0.0,
            "callouts": [],
        }
        callouts: list[dict[str, Any]] = []
        for raw_callout in raw.get("callouts") or []:
            location = raw_callout.get("location") or {}
            if location.get("x") is None or location.get("y") is None:
                continue
            u, v = game_to_minimap(location["x"], location["y"], entry)
            if not (0.0 <= u <= 1.0 and 0.0 <= v <= 1.0):
                raise ValueError(
                    f"callout {raw_callout.get('regionName')!r} on {name} "
                    f"maps outside [0, 1]: ({u:.4f}, {v:.4f})"
                )
            callouts.append(
                {
                    "name": raw_callout.get("regionName") or "",
                    "region": raw_callout.get("superRegionName") or "",
                    "x": location["x"],
                    "y": location["y"],
                    "u": round(u, 6),
                    "v": round(v, 6),
                }
            )
        callouts.sort(key=lambda item: (item["region"], item["name"]))
        entry["callouts"] = callouts
        maps.append(entry)
    return {"source": source_url, "maps": maps}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Fetch calibrated VALORANT minimap metadata."
    )
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--source", default=SOURCE_URL)
    args = parser.parse_args(argv)

    payload = build_maps_payload(_fetch(args.source), args.source)
    payload["fetched_at"] = (
        datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z")
    )
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=True) + "\n", encoding="utf-8"
    )
    print(f"wrote {len(payload['maps'])} maps to {out_path}")
    for map_meta in payload["maps"]:
        print(f"  {map_meta['key']}: {len(map_meta['callouts'])} callouts")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
