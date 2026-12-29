# OpZone

OpZone is a client-side VALORANT Operator sightline and counter-smoke tool for coaches and players. It places real pro Operator kills and deaths on calibrated minimaps and shows, live, how much of that sightline traffic a smoke or a Viper wall would block.

A coach checking a smoke angle usually has to eyeball it in a custom game. OpZone starts from pro match telemetry instead: pick a slice, drop utilities, read the coverage.

Live demo: https://alvinagustus.github.io/opzone/ (GitHub Pages, served from the `gh-pages` branch).
Demo video: https://youtu.be/0wA0PBDx9LA

![OpZone tactical workspace showing Cloud9 Pearl Defense Operator sightlines and k=2 counter-smoke coverage](docs/opzone-preview.png)

## What it does

- Calibrated minimap with Circuit (`All / VCT / GC`), Team, Map, Side, Player and round-clock filters (All, 0 to 20 s, 20 to 45 s, 45 s+), Operator sightlines, Op Death markers and kill-cluster badges.
- Up to 3 blocking utilities: Omen Dark Cover or Brimstone Sky Smoke (410 units), Viper Poison Cloud or Harbor Cove (450), Astra Nebula (475), or a two-ended Viper Toxic Screen wall.
- Live % Sightlines Denied and Pro Kills Prevented while you place or drag a utility. The canvas redraws on the next animation frame.
- Auto-Optimize Smoke for k = 1 or k = 2, using the selected smoke radius and the same greedy 2D geometric solver as the Python pipeline, with a reminder to drag suggested smokes to the nearest chokepoint or perch.
- Shareable URL state (`Copy link`) encoding active filters, callout toggle and placed utilities in query parameters, plus one-click annotated map snapshot export (`Export PNG`).
- Counter Drawer: click a kill cluster or an Op Death cross, or open the current slice, to see an aggregate summary of top pre-death opponent utilities (≤ 5 s, temporal proximity only) and top Op-killing weapons above the per-round VOD review list.
- Copy or download the Anti-Op Brief as Markdown: filters, coverage numbers, placed utilities with nearest callouts, aggregate counter summary, and the counter rounds.
- Dedicated **Strategy Maker** mode (separate tab in the top header from **Op Sightlines**): clean calibrated minimap with an optional `Sightlines` overlay toggle, freehand `Draw (D)` and directional `Arrow (A)` tools (6 colors, `2px/4px/7px`, dashed option), `Note (T)` callouts, draggable `Agent (P)` role pins (`OP`, `ENT`, `SMK`, `INI`, `SEN`, capped at 5 Ally / 5 Enemy to match 5v5), `Spike (S)` marker (capped at 1 per round; clicking moves it), `Move (V)`, `Erase (E)`, Undo/Redo (`Ctrl+Z`/`Ctrl+Y`), up to 8 animated round steps (`Play`), `localStorage` autosave, and local JSON Save/Load.

## Built with JetBrains

OpZone is developed in **PyCharm** with **JetBrains Air** and **Junie**:
- **PyCharm** manages the Python data extraction & calibration pipeline (`pipeline/`), pytest test runner, and workspace VCS.
- **JetBrains Air + Junie** drove the map-first tactical workspace redesign (layout, local typography, responsive breakpoints, and headless verification across desktop and mobile viewports).
- See [docs/WORKFLOW_STORY.md](docs/WORKFLOW_STORY.md) for the full JetBrains Air / Junie workflow write-up and verification log.

## Getting started

Requirements: Node.js 22 (tested on 22.22.1) and npm 9+. Python 3.11+ is only needed for the data pipeline (Python 3.14+ uses stdlib `compression.zstd`; Python 3.11–3.13 automatically uses `zstandard` from `pipeline/requirements.txt`).

From the repository root, run the frontend:

```bash
cd app
npm ci
npm run dev
npm test
npm run build
npm run preview
```

`npm run dev` serves the app with hot reload. `npm test` runs the Vitest suite once. `npm run build` type-checks and writes `app/dist/`. `npm run preview` serves that build at http://localhost:4173. The hosted demo is at https://alvinagustus.github.io/opzone/ and is published from the `gh-pages` branch.

The app is 100% client-side: it fetches `maps.json` and `opzone_bundle.json` from `data/` (built from `app/public/data/`) and minimap images from valorant-api.com at runtime. No backend or API key.

Back at the repository root, the data pipeline is:

```bash
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r pipeline/requirements.txt

# Optional: refresh map metadata (needs network); maps.json is committed.
python3 pipeline/fetch_maps.py

export STL_DATA_DIR=/path/to/grid-data
python3 pipeline/extract_opzone.py --data "$STL_DATA_DIR"
python3 pipeline/calibration_check.py

python3 -m pytest pipeline -q
bash scripts/check_no_data.sh
bash scripts/check_repo_scope.sh
```

`STL_DATA_DIR` is the GRID data directory with `meta/`, `val/` and `val-ability-supplements/`. `extract_opzone.py` accepts `--data` and falls back to `STL_DATA_DIR`. It streams `.jsonl.zst` feeds and writes only the bundle.

## Using it

1. Pick Circuit (`All / VCT / GC`), Team, Map, Side, Player and round clock. The view opens on Cloud9, Pearl, Defense, with 17 sightlines (a readable slice in the 10 to 60 range). `All Pro Corpus` stays available as the first Team option for viewing the full corpus. Player options come from the current Circuit/Team/Map/Side kill slice.
2. Pick a counter utility and click the map to place it. Drag a smoke center or a wall endpoint to move it. Arrow keys nudge the selected utility by 100 units (500 with Shift). Delete or Backspace removes it, and Delete selected and Clear all are in the placed utilities panel. Placement stops at 3 utilities.
3. Read % Sightlines Denied and Pro Kills Prevented in Live coverage. Blocked sightlines turn slate on the map.
4. Pick k = 1 or k = 2 and press Auto-Optimize Smoke to replace the placed utilities with suggested centers for the selected circular smoke. Suggestions stay draggable so coaches can snap them to the nearest chokepoint or perch. The button is disabled while Viper Toxic Screen is selected.
5. Use **Copy link** to share the exact filter slice and utility placements via URL parameters, or **Export PNG** to download an annotated map image with the active coverage header.
6. Click a kill cluster badge or an Op Death cross to open the Counter Drawer for that player's Operator deaths in the current map, side and round clock. Open counter drawer uses the current filter slice instead, showing top pre-death utilities (≤ 5 s, temporal proximity only) and top Op-killing weapons above the round list. Hold Shift while clicking a marker to place a utility on top of it.
7. Press Copy Anti-Op Brief or Download .md (`opzone-anti-op-brief.md`). If the clipboard API is unavailable, the drawer shows the Markdown in a text box to copy manually.
8. Switch to **Strategy Maker** in the top header for a clean tactical board (sightlines stay hidden unless you toggle `Sightlines` on). Draw routes (`D`/`A`), add notes (`T`), place up to 5v5 agents (`P`) and 1 Spike (`S`), add up to 8 steps (`+ Step`), animate transitions with **Play**, save/load `.json`, or use **Export PNG**.

## How it works

```text
valorant-api.com -> fetch_maps.py -> app/public/data/maps.json
GRID feeds ($STL_DATA_DIR) -> extract_opzone.py -> app/public/data/opzone_bundle.json
maps.json + opzone_bundle.json -> TypeScript geometry -> live minimap, solver, brief
```

`fetch_maps.py` pulls map metadata from valorant-api.com and writes calibration scalars and callouts to `maps.json`. `pipeline/sources.py` handles GRID feed discovery and streaming, `pipeline/bundle_schema.py` validates and encodes the compact row schema, and `pipeline/extract_opzone.py` coordinates extraction to emit each Operator kill and death as one compact row. The frontend decodes each row through `field_order`, reads map calibration from `maps.json`, and runs the same filters on kills and deaths. `app/src/geometry.ts` mirrors `pipeline/geometry.py` for the minimap transform and blocking tests, and delegates the greedy solver to `app/src/geometry-solver.ts` (backed by spatial grid helpers in `app/src/grid.ts`). Minimap images load from `minimap_url` and fall back to a calibrated grid if an image fails. [docs/METHODOLOGY.md](docs/METHODOLOGY.md) covers formulas, field definitions, extraction rules and frontend details.

## Data

| Item | Value |
| --- | --- |
| Valid series | 817 |
| Valid games | 1,983 |
| Calibrated maps | 13 |
| Teams | 160 (21 VCT, 139 Game Changers) |
| Operator kills | 8,187 |
| Operator deaths | 7,026 |
| Deaths with pre-death utility | 3,771 |
| Bundle size | 1.74 MB raw, under the 2 MB cap |

Each record is a 12-value row; field names live once in `field_order`, so a reordered field list still decodes. Object rows would take 3,342,524 bytes, over the 2 MB cap; rows keep every record at 1,740,455 bytes. See [docs/METHODOLOGY.md](docs/METHODOLOGY.md) for field order and definitions.

## Verification

Run from the repository root with the Python venv from Getting started active:

```bash
(cd app && npm ci && npm test && npm run build)
python3 -m pytest pipeline -q
bash scripts/check_no_data.sh
bash scripts/check_repo_scope.sh
```

The frontend suite runs 152 tests across 8 files and the pipeline suite runs 31 tests. A fresh extraction reproduces the committed bundle row for row (8,187 kills, 7,026 deaths; only `generated_at` differs).

## Limits

- Sightlines are 2D horizontal projections using in-game x and y only. No elevation, no 3D wall geometry and no one-way smoke physics. A smoke blocks when its 2D circle meets the sightline segment; a wall blocks when its 2D segment crosses it.
- `pre_util` lists opponent utility cast within 5 seconds before a death, up to 3 entries, closest first. It is temporal proximity, not a confirmed blind, hit or effect.
- Operator deaths use Operator possession at barrier drop, read from the freeze-end inventory. Mid-round drops and pickups are not tracked.
- The extractor skips and counts records whose positions map outside [0, 1]. Nothing is sampled or dropped for size.
- The solver is greedy, not an exhaustive optimum, and the UI runs it for k = 1 or 2 circular smokes only.
- Counter Drawer rounds carry series id, round id and round clock. No VOD URL or VOD timestamp is stored.

## Repository layout

```text
app/       Vite + TypeScript frontend: index.html, package.json, package-lock.json, src/, tests/, public/data/
pipeline/  sources, bundle schema, extraction, map fetch, calibration check, geometry, Python tests
docs/      METHODOLOGY.md, WORKFLOW_STORY.md, opzone-preview.png
scripts/   data and repository scope guards
```

## Data source and license

- Map metadata, calibration scalars, callout names and minimap URLs come from valorant-api.com. Minimap images are loaded at runtime and not stored in this repository.
- Match telemetry comes from GRID event feeds used under the hackathon data license (Sky's The Limit 2026, Cloud9 x JetBrains). Raw GRID files are not redistributed; the bundle is a derived Operator-level extract.
- VALORANT is a trademark of Riot Games, Inc.
- Code is MIT licensed. See `LICENSE`.
