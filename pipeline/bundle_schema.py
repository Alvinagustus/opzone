#!/usr/bin/env python3
"""Compact OpZone bundle schema: rows, assembly, validation, calibration."""
from __future__ import annotations

import json
import math
import sys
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

TOP_LEVEL_KEYS = ("meta", "teams", "field_order", "kills", "deaths")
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
EXPECTED_FIELD_ORDER = {
    "kills": list(KILL_KEYS),
    "deaths": list(DEATH_KEYS),
}
TEXT_FIELDS = ("series_id", "round_id", "map", "team_id", "player", "agent")
SIDES = ("attack", "defense")


def load_maps(path: str | Path = DEFAULT_MAPS) -> dict[str, dict[str, Any]]:
    """Load maps.json keyed by each map's lowercase key."""
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    return {str(meta["key"]): meta for meta in payload["maps"]}


def _is_digits(text: str) -> bool:
    return bool(text) and text.isascii() and text.isdigit()


def _round_sort_key(round_id: str) -> tuple[int, int]:
    """Parse ``round-N`` or ``<session>:round-N`` into (session, round number).

    Malformed ids raise ValueError instead of sorting as round 0.
    """
    if not isinstance(round_id, str):
        raise ValueError(f"malformed round id {round_id!r}")
    session_text, separator, round_text = round_id.rpartition(":")
    if not separator:
        session_text = ""
        round_text = round_id
    elif not _is_digits(session_text):
        raise ValueError(f"malformed round id {round_id!r}")
    if not round_text.startswith("round-") or not _is_digits(round_text[6:]):
        raise ValueError(f"malformed round id {round_id!r}")
    session = int(session_text) if session_text else 0
    return session, int(round_text[6:])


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


def encode_rows(
    records: Iterable[Mapping[str, Any]], keys: Sequence[str]
) -> list[list[Any]]:
    """Project named records onto compact value rows in key order."""
    return [[record[key] for key in keys] for record in records]


def row_to_record(row: Any, keys: Sequence[str]) -> dict[str, Any] | None:
    """Zip one compact row into a named record, or None when malformed."""
    if not isinstance(row, (list, tuple)) or len(row) != len(keys):
        return None
    return dict(zip(keys, row))


def decode_rows(rows: Any, keys: Sequence[str]) -> list[dict[str, Any]]:
    """Decode compact rows into named records, skipping malformed rows."""
    records: list[dict[str, Any]] = []
    for row in rows or []:
        record = row_to_record(row, keys)
        if record is not None:
            records.append(record)
    return records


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
        "kills": encode_rows(kills, KILL_KEYS),
        "deaths": encode_rows(deaths, DEATH_KEYS),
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


def minimap_point(
    x: float, y: float, map_meta: Mapping[str, Any]
) -> tuple[float, float]:
    """Convert game (x, y) to normalized minimap (u, v)."""
    return game_to_minimap(float(x), float(y), map_meta)


def point_within_minimap(x: float, y: float, map_meta: Mapping[str, Any]) -> bool:
    """True when game (x, y) maps inside the [0, 1] minimap square."""
    u, v = minimap_point(x, y, map_meta)
    return 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0


def require_map(
    maps: Mapping[str, Mapping[str, Any]], map_key: Any
) -> Mapping[str, Any]:
    """Look up a map by key, raising ValueError for an unknown map.

    Every caller that needs map metadata goes through this guard, so an
    unknown map is never silently treated as inside the minimap.
    """
    map_meta = maps.get(map_key) if isinstance(map_key, str) else None
    if map_meta is None:
        raise ValueError(f"map {map_key!r} is not in maps.json")
    return map_meta


def calibration_coverage(
    bundle: Mapping[str, Any], maps: Mapping[str, Mapping[str, Any]]
) -> tuple[int, int]:
    """Count bundle points whose minimap (u, v) lands inside [0, 1].

    Rows with a malformed shape are skipped. A row whose map is missing from
    ``maps`` raises ValueError, matching extraction and validation.
    """
    inside = 0
    total = 0
    for record in decode_rows(bundle.get("kills"), KILL_KEYS):
        map_meta = require_map(maps, record["map"])
        for x_key, y_key in (("op_x", "op_y"), ("vic_x", "vic_y")):
            total += 1
            if point_within_minimap(record[x_key], record[y_key], map_meta):
                inside += 1
    for record in decode_rows(bundle.get("deaths"), DEATH_KEYS):
        map_meta = require_map(maps, record["map"])
        total += 1
        if point_within_minimap(record["x"], record["y"], map_meta):
            inside += 1
    return inside, total


def _is_number(value: Any) -> TypeGuard[int | float]:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _is_int(value: Any) -> TypeGuard[int]:
    return isinstance(value, int) and not isinstance(value, bool)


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
            fail("field_order.kills must match the canonical kill field order")
        if field_order.get("deaths") != list(DEATH_KEYS):
            fail("field_order.deaths must match the canonical death field order")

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
        u, v = minimap_point(x, y, map_meta)
        if not (0.0 <= u <= 1.0 and 0.0 <= v <= 1.0):
            fail(f"{label} maps outside [0, 1]: ({u:.4f}, {v:.4f})")

    def check_row(
        row: Any, keys: Sequence[str], label: str
    ) -> Mapping[str, Any] | None:
        if not isinstance(row, list):
            fail(f"{label} must be a list of {len(keys)} values")
            return None
        if len(row) != len(keys):
            fail(f"{label} must have {len(keys)} values")
            return None
        record = row_to_record(row, keys)
        if record is None:
            return None
        for field in TEXT_FIELDS:
            check_text(record, label, field)
        if record.get("side") not in SIDES:
            fail(f"{label}.side must be attack or defense")
        check_clock(record, label)
        return record

    def check_map(record: Mapping[str, Any], label: str) -> Mapping[str, Any] | None:
        try:
            return require_map(maps, record.get("map"))
        except ValueError as exc:
            fail(f"{label}.{exc}")
            return None

    for index, row in enumerate(kills):
        label = f"kills[{index}]"
        record = check_row(row, KILL_KEYS, label)
        if record is None:
            continue
        map_meta = check_map(record, label)
        check_point(record, label, "op_x", "op_y", map_meta)
        check_point(record, label, "vic_x", "vic_y", map_meta)

    for index, row in enumerate(deaths):
        label = f"deaths[{index}]"
        record = check_row(row, DEATH_KEYS, label)
        if record is None:
            continue
        weapon = record.get("killer_weapon")
        if weapon is not None and (not isinstance(weapon, str) or not weapon):
            fail(f"{label}.killer_weapon must be null or a non-empty string")
        map_meta = check_map(record, label)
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
