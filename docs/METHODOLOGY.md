# OpZone Methodology

This document describes how the OpZone bundle and geometry are built and what the numbers mean. Counts and outputs below come from the committed bundle and the GRID VALORANT corpus; the Reproducibility section lists the commands that produce them.

## 1. Data scope and filtering

Inputs are the GRID VALORANT starter data under `$STL_DATA_DIR`: event feeds in `val/`, ability casts in `val-ability-supplements/`, and CSV tables in `meta/`. The pipeline streams `.jsonl.zst` files with Python's `compression.zstd` and writes nothing to disk except the final bundle.

From `meta/games.csv`, filtering to `title == "val"`:

- 2,081 game rows across 856 series.
- 1,983 rows have `session_valid == "True"` and cover 817 series. These are the valid games.
- 98 rows have `session_valid == "False"` and belong to 39 series that have no valid game. No series mixes valid and invalid games.
- 857 feed files exist in `val/`. Series `2855902` has a feed file but no row in `meta/games.csv`, so it is never selected.
- Valid games use 13 distinct maps: abyss, ascent, bind, breeze, corrode, fracture, haven, icebox, lotus, pearl, split, summit, sunset.
- `meta/teams.csv` has 160 VALORANT teams, all written to `teams` in the bundle. `Cloud9` (id 79) has `is_gc: false`. `Cloud9 GC` (id 3429) has `is_gc: true` because its events string contains "Game Changers".
- `val-ability-supplements/` has 856 files, one per series in `games.csv`.

Selection rules in `pipeline/extract_opzone.py`:

1. **Valid games only.** A game's events are used only when its `games.csv` row has `session_valid == "True"`. Events for invalid games are skipped at the per-event check.
2. **Valid series only.** A series is processed if at least one of its games is valid and the feed file exists. The 39 invalid-only series are skipped before any event is read. `meta.series_count` is the number of selected series (817) and `meta.games_count` is the number of valid games in them (1,983).
3. **Multi-session round ids.** Each `grid-started-feed` event increments a session counter and resets the current game, round, freeze-end timestamp and round roster. When a feed holds more than one `grid-started-feed`, every emitted `round_id` is prefixed `<session>:<round_id>` so rounds from different sessions do not collide. With a single feed session, `round_id` stays `round-N`. Round ids repeat across games of a series: 802 of the 4,815 `(series_id, round_id)` pairs among kill records appear on more than one map, so a round is uniquely keyed by `(series_id, map, round_id)`. In this corpus only series 2855006 and 2890336 span two sessions in `games.csv`, and both are invalid-only, so no emitted record carries a session prefix.
4. **Rollbacks.** A `series-!started-game` event names a rolled-back game id (an abandoned map attempt). The extractor collects those ids while streaming and drops every kill and death for those games after the series stream ends. A kill is dropped even when its event arrived before the rollback event. `test_extract_from_envelopes_rollback_invalid_session_and_pre_util` places a kill before a later rollback envelope and asserts `dropped_kills == 1`.

## 2. Coordinate calibration

Map metadata comes from `https://valorant-api.com/v1/maps`, fetched by `pipeline/fetch_maps.py`. `maps.json` has top-level keys `source`, `maps` and `fetched_at` (committed value `2026-12-23T13:25:27Z`). Minimap images are referenced by URL and are not stored in the repository. Maps without a `displayName`, a `displayIcon`, or nonzero `xMultiplier` and `yMultiplier` are dropped. Each kept map stores `uuid`, `name`, lowercase `key`, `map_url`, `minimap_url` (the `displayIcon` URL), the four scalars, and `callouts` with `name`, `region`, raw `x` and `y`, and transformed `u` and `v` rounded to 6 decimals. A callout that transforms outside [0, 1] raises an error during the build. The committed file has 13 maps and 300 callouts.

Transform for in-game coordinates `(x, y)` in Unreal units:

- `u = y * xMultiplier + xScalarToAdd`
- `v = x * yMultiplier + yScalarToAdd`

`maps.json` stores the scalars as `x_multiplier`, `y_multiplier`, `x_scalar_to_add` and `y_scalar_to_add`. `geometry.game_to_minimap` computes:

- `u = y * x_multiplier + x_scalar_to_add`
- `v = x * y_multiplier + y_scalar_to_add`

The y coordinate drives u and the x coordinate drives v. This is the formula published with the valorant-api map data, not an x-to-u mapping.

Verification. Extraction checks each candidate point before writing it. A kill event requires both the Operator point and the victim point inside [0, 1] on the map named by `games.csv`. A death record requires the victim point inside [0, 1]. `pipeline/calibration_check.py` re-validates the bundle with `validate_bundle` and recomputes `(u, v)` for every point. Expected output (exit 0):

```text
calibration: 23400/23400 points inside [0,1] (100.00%)
example 1: series 2748743 round-4 pearl defense icy (jett) clock 32.3s | op=(0.050,0.637) near Main (B) d=0.097 | victim=(0.177,0.749) near Ramp (B) d=0.031
example 2: series 2748743 round-8 split defense yay (chamber) clock 13.4s | op=(0.290,0.360) near Tower (A) d=0.035 | victim=(0.483,0.321) near Ramps (A) d=0.040
example 3: series 2748744 round-11 bind attack artzin (deadlock) clock 7.7s | op=(0.197,0.631) near Fountain (B) d=0.062 | victim=(0.228,0.415) near Garden (B) d=0.023
```

The 23,400 points are 2 * 8,187 kill points plus 7,026 death points. `pick_examples` picks the first kill from up to three distinct maps, which is why the three examples land on pearl, split and bind. The nearest callout is the callout with minimum Euclidean distance in normalized `(u, v)` space, and `d=` in the output is that distance. It is a sanity check that points land near named map areas, not a polygon or region assignment.

## 3. Extraction definitions

**Events used.** `_read_envelopes` streams envelopes from `val/events_{series_id}_grid.jsonl.zst` and keeps a line only if it contains one of the strings `player-killed-player`, `round-ended-freezetime`, `game-started-round`, `grid-started-feed` or `series-!started-game`. Matching lines are parsed as JSON.

**Round timing.** `game-started-round` sets the current game (actor id) and current round (target id) and clears round state. `round-ended-freezetime` sets `round_start_epoch` from the envelope's `occurredAt` and builds the round roster from `seriesState.games[]` for the current game. Each roster entry holds team id, side, player id, player name, agent (from the player's `character.name`, falling back to `meta/rosters.csv`) and a `has_op` flag that is true when the player's `inventory.items` contains an item with `id == "operator"`. `clock_s` on every emitted record is the kill envelope's `occurredAt` minus `round_start_epoch`, rounded to one decimal. Kills with no game, no round, no freeze end, or a negative clock are skipped and counted.

**Player identity.** For a kill event the extractor reads actor and target state from the event (`teamId`, `side`, `name`, `game.position`). Team, side and name fall back to the freeze-end round roster. Agent comes from the freeze-end roster and falls back to `meta/rosters.csv`; agents are lowercase. Sides are normalized so `attacker` and `attack` become `attack`, and `defender` and `defense` become `defense`. Same-team kills are skipped.

**Per-kill weapon.** For each `player-killed-player` event the extractor reads `actor.stateDelta.round.weaponKills`. This delta holds the weapon or weapons for that kill, for example `{"operator": 1}`. The extractor never uses `actor.state.round.weaponKills` as a fallback, because that value is cumulative over the round: a player who got an Operator kill earlier and then a rifle kill would still show `operator` in cumulative state. `test_extract_uses_per_kill_weapon_delta_not_cumulative_state` checks that an empty delta with cumulative `operator` state does not produce an Operator kill.

**Weapon name.** `_weapon_name` returns the single key when the delta has one key, `"operator"` when the delta has several keys and one of them is `operator`, the alphabetically first key otherwise, and `null` when the delta has no weapon keys (ability kills and other weaponless kills).

**Operator kill.** A kill is an Operator kill when `"operator"` is a key in the per-kill weapon delta. Fields: `series_id`, `round_id`, `clock_s`, `map` (from the game's `games.csv` row), `side`, `team_id`, `player`, `agent` from the killer (actor), `op_x`, `op_y` from the killer's `state.game.position`, and `vic_x`, `vic_y` from the victim's (target's) position. Positions are rounded to integer game units. A missing killer name, team, side or agent is skipped. The killer point and the victim point must both map inside [0, 1].

**Operator death.** A death is recorded when the victim of a kill is flagged `has_op` from the current round's freeze-end roster, meaning the victim held the Operator when the round left freeze time. Fields: `side`, `team_id`, `player`, `agent` from the victim, `x`, `y` from the victim's position on the kill event, and `killer_weapon` from the killer's per-kill weapon delta name (so `null` for ability kills). The victim point must map inside [0, 1]. One kill event can produce both an Operator kill and an Operator death, for example when an Operator kills an Operator. 302 of the 7,026 death records have `killer_weapon` equal to `operator`.

**Pre-death utility (`pre_util`).** Source: `val-ability-supplements/{series_id}.jsonl.zst`. A row is a usable cast only when all of these hold:

- `in_grid` is true;
- `quality == "ok"`;
- `occurred_at`, `game_id`, `player_id` and `ability` are present.

Casts are indexed by `game_id`. For each death, candidates are casts from the same game with `death_epoch - 5.0s <= occurred_at <= death_epoch` (inclusive, with a 1e-9 tolerance). The caster's team is looked up in `meta/rosters.csv` by `(game_id, player_id)`. Casts with no roster row, or with the same team as the victim, are ignored. Candidates are walked from latest to earliest, so the first three kept are the closest to the death; the list is capped at 3. `dt_s` is `death_epoch - occurred_at` rounded to one decimal and always lies in [0, 5]. Each entry is `{"ability", "agent", "dt_s"}`, with `agent` taken from the caster's roster row (lowercase, `"unknown"` when absent). Entries are ordered by `dt_s` ascending. In the committed bundle, 3,771 of 7,026 deaths have at least one entry, with 6,483 entries in total; 3,255 deaths have none.

**Temporal proximity label.** `pre_util` means only "this opponent utility was cast within 5 seconds before this Operator death". It does not establish that the cast blinded, damaged or hit the Operator holder, that it covered the death position, or that it caused the death. The label describes a temporal proximity window only, not confirmed utility impact.

**Possession limitation.** Death records use the freeze-end inventory as the possession state for the whole round. Drops and pickups after the barrier drops are not tracked. A player who picked up an Operator mid-round is not recorded as an Operator holder, and a holder who dropped the weapon is still recorded if killed. The same freeze-end roster supplies the fallback team, side, name, agent and `has_op`.

**Ordering.** The extractor sorts kills and deaths by `(series_id, map, session, round_number, clock_s, team_id, player)`. `round_number` is parsed from `round-N`; `session` is 0 when no session prefix is present.

## 4. Geometry

**Units.** Geometry is in VALORANT game units: 1 unit = 1 cm, 100 units = 1 m. Reference smoke radii are 410 units for Omen Dark Cover and Brimstone Sky Smoke, 450 for Viper Poison Cloud and Harbor Cove, and 475 for Astra Nebula. `geometry.py` takes `radius` as an argument and does not hard-code those values.

**Point to segment.** `segment_intersects_circle(p1, p2, center, radius)` computes the minimum Euclidean distance from `center` to the closed segment `p1 -> p2`. It projects the point onto the segment direction and clamps the projection parameter to [0, 1]; a zero-length segment falls back to the point distance. The sightline is blocked when `distance^2 <= radius^2`, so a segment that ends inside or exactly on the circle counts. A negative radius raises `ValueError`.

**Segment to segment.** `segment_intersects_segment(p1, p2, w1, w2)` is true when two closed 2D segments cross properly, touch at an endpoint, or overlap collinearly. Collinear cases use an on-segment bounding-box test with epsilon 1e-9. Touching and overlapping count as intersection.

**Auto-Solver.** `find_optimal_smokes(segments, radius, k=1, grid=100.0)`:

1. For each of up to `k` rounds, build candidate centers from every sightline not yet covered at the 25%, 50% and 75% points of the segment. Snap each candidate to the nearest 100-unit lattice point with `round(x / 100) * 100` (Python `round`). Deduplicate candidates.
2. Score each candidate by the number of uncovered sightlines it blocks, using `segment_intersects_circle` at the snapped center. Iterate candidates in lexicographic `(x, y)` order and replace the best only when coverage is strictly greater, so equal coverage keeps the lexicographically smallest candidate.
3. Add the best center to the result, remove the sightlines it covers, and repeat while rounds remain and uncovered sightlines exist. If no candidate covers anything, stop.
4. The function accepts any `k >= 1`; the tests exercise k=1 and k=2. It returns at most `k` centers. `k < 1` or `radius < 0` raises `ValueError`.

Scoring uses the snapped center, so the lattice point is what must intersect the smoke circle. The function is deterministic: the same segments, radius, k and grid return the same centers in the same order. Tests check that three parallel sightlines 100 units apart plus one far sightline return `[(500.0, 0.0)]` for k=1, return two centers for k=2, and break an equal-coverage tie between two two-line clusters to `[(500.0, 0.0)]`. `k` placement is greedy, not an exhaustive optimum.

## 5. Bundle encoding and size

Top-level keys, in file order: `meta`, `teams`, `field_order`, `kills`, `deaths`. The validator rejects any missing or extra top-level key.

- `meta`: `{"generated_at": "2026-12-23T15:02:20Z", "series_count": 817, "games_count": 1983, "op_kills_count": 8187, "op_deaths_count": 7026}`.
- `teams`: 160 entries `{"id", "name", "is_gc"}`, sorted by lowercase name then id.
- `field_order.kills`: `["series_id", "round_id", "clock_s", "map", "side", "team_id", "player", "agent", "op_x", "op_y", "vic_x", "vic_y"]`.
- `field_order.deaths`: `["series_id", "round_id", "clock_s", "map", "side", "team_id", "player", "agent", "x", "y", "killer_weapon", "pre_util"]`.
- `kills[i]` is an array of 12 values in `field_order.kills` order. `deaths[i]` is an array of 12 values in `field_order.deaths` order. `pre_util` stays a list of `{"ability", "agent", "dt_s"}` objects with at most 3 entries.
- Coordinates are integers, `clock_s` has at most one decimal, and `generated_at` is a UTC ISO timestamp ending in `Z`.
- Serialization is `json.dumps` with separators `(",", ":")`, `ensure_ascii=True`, `allow_nan=False`, plus a trailing newline.

**Decode a row.** Zip each row with the matching field list:

```python
import json

bundle = json.load(open("app/public/data/opzone_bundle.json", encoding="utf-8"))
kill_keys = bundle["field_order"]["kills"]
death_keys = bundle["field_order"]["deaths"]
kills = [dict(zip(kill_keys, row)) for row in bundle["kills"]]
deaths = [dict(zip(death_keys, row)) for row in bundle["deaths"]]
```

**Kill row fields (`field_order.kills`).**

| Index | Field | Type | Meaning |
| ---: | --- | --- | --- |
| 0 | series_id | string | GRID series id |
| 1 | round_id | string | `round-N`, or `<session>:round-N` when the feed has more than one `grid-started-feed` |
| 2 | clock_s | number | seconds since the freeze end of that round, one decimal |
| 3 | map | string | map key matching `maps.json` |
| 4 | side | string | `attack` or `defense`, side of the Operator player who got the kill |
| 5 | team_id | string | team of the Operator player |
| 6 | player | string | player name of the Operator player |
| 7 | agent | string | agent of the Operator player, lowercase |
| 8 | op_x | integer | Operator player x position, game units |
| 9 | op_y | integer | Operator player y position, game units |
| 10 | vic_x | integer | victim x position, game units |
| 11 | vic_y | integer | victim y position, game units |

**Death row fields (`field_order.deaths`).**

| Index | Field | Type | Meaning |
| ---: | --- | --- | --- |
| 0 | series_id | string | GRID series id |
| 1 | round_id | string | same rule as kills |
| 2 | clock_s | number | seconds since the freeze end of that round, one decimal |
| 3 | map | string | map key matching `maps.json` |
| 4 | side | string | side of the Operator holder who died |
| 5 | team_id | string | team of the Operator holder |
| 6 | player | string | player name of the Operator holder |
| 7 | agent | string | agent of the Operator holder, lowercase |
| 8 | x | integer | Operator holder x position, game units |
| 9 | y | integer | Operator holder y position, game units |
| 10 | killer_weapon | string or null | weapon that killed the Operator holder; null for ability kills or when the kill has no weapon delta |
| 11 | pre_util | array | up to 3 `{ability, agent, dt_s}` objects, closest first |

A death row holds 12 values like a kill row. Its last value, `pre_util`, is itself a list of objects.

**Why rows.** The bundle has 8,187 kill records and 7,026 death records. Re-serializing the same bundle with object rows, where the 12 field names repeat in every record and separators stay compact, measures 3,342,524 bytes. That exceeds `MAX_BUNDLE_BYTES = 2_000_000`. Row encoding stores one value array per record and one shared `field_order` object for the names, and keeps every record and every field.

**Measured sizes.**

- raw file: 1,740,455 bytes, equal to `Path("app/public/data/opzone_bundle.json").stat().st_size` and to `len(payload.encode("utf-8"))`;
- gzip: 323,657 bytes, computed as `len(gzip.compress(payload.encode("utf-8"), compresslevel=9))`, the same expression `extract_opzone.py` runs;
- cap: 2,000,000 bytes. The extractor refuses to write a larger bundle, and `test_saved_bundle_schema_counts_and_calibration` asserts the committed file is at or under the cap.

**Validation rules.** `validate_bundle` runs on write; `calibration_check.py` and the tests run it on read. It enforces:

- exactly five top-level keys; `field_order` has exactly `kills` and `deaths` with the field order above;
- meta counts are non-negative integers, `op_kills_count == len(kills)`, `op_deaths_count == len(deaths)`, and `generated_at` is a UTC ISO timestamp;
- `teams` is non-empty, each entry has exactly `id`, `name`, `is_gc`, and ids are unique and non-empty;
- every row is a 12-value list; required strings are non-empty; `side` is `attack` or `defense`; `map` exists in `maps.json`;
- `clock_s` is finite, non-negative and has at most one decimal; coordinates are integers and map inside [0, 1] on their map;
- `killer_weapon` is null or a non-empty string; `pre_util` has at most 3 entries, each with exactly `ability`, `agent` and `dt_s`, non-empty strings, `dt_s` in [0, 5], sorted ascending.

## 6. Reproducibility

Commands run from the repository root with `python3.14` (Python 3.14.9) and `$STL_DATA_DIR` set to the GRID data directory.

**Full extraction** (streams all 817 series from the data directory and writes the bundle only if validation and the 2,000,000 byte cap pass):

```bash
python3.14 pipeline/extract_opzone.py \
  --data "$STL_DATA_DIR" \
  --out app/public/data/opzone_bundle.json
```

**Calibration check** (exit 0):

```text
$ python3.14 pipeline/calibration_check.py
calibration: 23400/23400 points inside [0,1] (100.00%)
example 1: series 2748743 round-4 pearl defense icy (jett) clock 32.3s | op=(0.050,0.637) near Main (B) d=0.097 | victim=(0.177,0.749) near Ramp (B) d=0.031
example 2: series 2748743 round-8 split defense yay (chamber) clock 13.4s | op=(0.290,0.360) near Tower (A) d=0.035 | victim=(0.483,0.321) near Ramps (A) d=0.040
example 3: series 2748744 round-11 bind attack artzin (deadlock) clock 7.7s | op=(0.197,0.631) near Fountain (B) d=0.062 | victim=(0.228,0.415) near Garden (B) d=0.023
```

**Tests** (exit 0):

```text
$ python3.14 -m pytest pipeline -q
..................                                                       [100%]
18 passed
```

**Bundle inspection** (exit 0):

```text
size: 1740455
gzip9: 323657
meta: {'generated_at': '2026-12-23T15:02:20Z', 'series_count': 817, 'games_count': 1983, 'op_kills_count': 8187, 'op_deaths_count': 7026}
teams: 160
kills: 8187 deaths: 7026
deaths with pre_util: 3771
deaths pre_util total entries: 6483
```

**Guards** (exit 0):

```text
$ bash scripts/check_no_data.sh
check_no_data: OK
$ bash scripts/check_repo_scope.sh
check_repo_scope: OK
```

**Data-scope counts** from `meta/games.csv`, `val/`, `val-ability-supplements/` and `meta/teams.csv` (exit 0):

```text
val game rows: 2081
distinct series: 856
session_valid values: True 1983, False 98
valid series: 817
invalid-only series: 39
feed files: 857
feed series not in meta: 2855902
val teams: 160
supplement files: 856
```
