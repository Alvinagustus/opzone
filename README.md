# OpZone

OpZone is a VALORANT Operator sightline and counter-smoke tool for coaches and players. It places real pro Operator kills and deaths on calibrated minimaps so you can test smoke and wall placements against sightlines that actually occurred.

A coach checking a smoke angle usually has to eyeball it in a custom game. OpZone starts from the other end: pro match telemetry on calibrated minimaps, so placement questions become geometry questions.

## What it does

- Calibrated map metadata for 13 maps: minimap scalars, 300 callouts and the valorant-api.com coordinate transform, applied and range checked.
- A compact bundle of 8,187 Operator kills and 7,026 Operator deaths from 817 series and 1,983 games, with positions, teams, players and round clocks.
- A streaming extraction pipeline that reads GRID event feeds directly and writes one validated bundle. No raw match data is copied into the repository.
- A geometry module with minimap conversion, point-to-segment and segment-to-segment tests, and a greedy solver that places up to k smokes to cover the most sightlines.

## Getting started

Requirements: Python 3.14 or newer (the extractor uses `compression.zstd` from the standard library), pytest, and a GRID VALORANT data directory. Run everything from the repository root.

```bash
python3.14 -m venv .venv
. .venv/bin/activate
python3.14 -m pip install -r pipeline/requirements.txt

# Optional: refresh map metadata (needs network); maps.json is committed.
python3.14 pipeline/fetch_maps.py

export STL_DATA_DIR=/path/to/grid-data
python3.14 pipeline/extract_opzone.py --data "$STL_DATA_DIR"
python3.14 pipeline/calibration_check.py

python3.14 -m pytest pipeline -q
bash scripts/check_no_data.sh
bash scripts/check_repo_scope.sh
```

`STL_DATA_DIR` is the GRID data directory with `meta/`, `val/` and `val-ability-supplements/`. `extract_opzone.py` accepts `--data` and falls back to `STL_DATA_DIR`. It streams `.jsonl.zst` feeds and writes only the bundle.

## How it works

```text
valorant-api.com -> fetch_maps.py -> maps.json
GRID feeds ($STL_DATA_DIR) -> extract_opzone.py -> opzone_bundle.json
maps.json + opzone_bundle.json -> geometry.py -> smoke placement
```

`fetch_maps.py` pulls map metadata from valorant-api.com and writes calibration scalars and callouts to `maps.json`. `extract_opzone.py` streams the GRID event and ability feeds, keeps valid games, drops rolled-back games, and emits each Operator kill and death as one compact row. `geometry.py` converts in-game x and y to minimap (u, v), tests sightlines against smoke circles and wall segments, and runs a greedy solver for one or more smokes. [docs/METHODOLOGY.md](docs/METHODOLOGY.md) covers the transform, extraction rules, field definitions and solver details.

## Data

| Item | Value |
| --- | --- |
| Valid series | 817 |
| Valid games | 1,983 |
| Calibrated maps | 13 |
| Teams | 160 |
| Operator kills | 8,187 |
| Operator deaths | 7,026 |
| Deaths with pre-death utility | 3,771 |
| Bundle size | 1.74 MB raw, under the 2 MB cap |

Each record is a 12-value row; field names live once in `field_order`. Object rows would take 3,342,524 bytes, over the cap. Rows keep every kill and death at 1,740,455 bytes. See [docs/METHODOLOGY.md](docs/METHODOLOGY.md) for field order and field definitions.

## Verification

```bash
python3.14 -m pytest pipeline -q
bash scripts/check_no_data.sh
bash scripts/check_repo_scope.sh
```

## Limits

- Sightlines are 2D: x and y only, with no elevation, 3D wall geometry or one-way smoke physics. A smoke blocks a sightline when its 2D circle meets the 2D segment.
- `pre_util` lists opponent utility cast within 5 seconds before a death, up to 3 entries, closest first. It is temporal proximity, not a confirmed blind, hit or effect.
- Operator deaths use Operator possession at barrier drop, read from the freeze-end inventory. Mid-round drops and pickups are not tracked.
- Out-of-map records are skipped at extraction and counted in the extractor output. Nothing is sampled or dropped for size.

Full rules and edge cases are in [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Data source and license

- Map metadata, calibration scalars, callout names and minimap URLs come from valorant-api.com. Minimap images are not stored in this repository.
- Match telemetry comes from GRID event feeds used under the hackathon data license (Sky's The Limit 2026, Cloud9 x JetBrains). Raw GRID files are not redistributed; the bundle is a derived Operator-level extract.
- VALORANT is a trademark of Riot Games, Inc.
- Code is MIT licensed. See `LICENSE`.
