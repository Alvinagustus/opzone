#!/usr/bin/env python3
"""Load GRID VALORANT metadata CSVs and stream zstd feed files."""
from __future__ import annotations

import csv
import io
import json
from datetime import datetime
from pathlib import Path
from typing import Any, Iterator, Mapping

try:
    from compression import zstd as _stdlib_zstd  # Python 3.14+
except ImportError:
    _stdlib_zstd = None

try:
    import zstandard as _zstandard  # Python 3.11-3.13 fallback
except ImportError:
    _zstandard = None

ENVELOPE_NEEDLES = (
    "player-killed-player",
    "round-ended-freezetime",
    "game-started-round",
    "grid-started-feed",
    "series-!started-game",
)


def parse_ts(value: str | None) -> float | None:
    """Convert an ISO timestamp to epoch seconds, or None when absent or invalid."""
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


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


def valid_games_by_series(
    games: Mapping[str, Mapping[str, Any]],
) -> dict[str, dict[str, Mapping[str, Any]]]:
    """Group valid games by series id, keeping the games.csv order."""
    by_series: dict[str, dict[str, Mapping[str, Any]]] = {}
    for game_id, meta in games.items():
        if meta["valid"]:
            by_series.setdefault(meta["series_id"], {})[game_id] = meta
    return by_series


def _iter_zstd_lines(path: str | Path) -> Iterator[str]:
    if _stdlib_zstd is not None:
        with _stdlib_zstd.open(path, "rt", encoding="utf-8") as handle:
            yield from handle
        return
    if _zstandard is not None:
        dctx = _zstandard.ZstdDecompressor()
        with open(path, "rb") as raw:
            with dctx.stream_reader(raw) as reader:
                with io.TextIOWrapper(reader, encoding="utf-8") as handle:
                    yield from handle
        return
    raise RuntimeError(
        "Zstandard support requires Python 3.14+ (compression.zstd) or the 'zstandard' package."
    )


def load_supplements(
    data_dir: str | Path, series_id: str
) -> list[tuple[float, str, str, str]]:
    """Usable ability casts for one series: (epoch, game_id, player_id, ability)."""
    path = Path(data_dir) / "val-ability-supplements" / f"{series_id}.jsonl.zst"
    if not path.exists():
        return []
    casts: list[tuple[float, str, str, str]] = []
    for line in _iter_zstd_lines(path):
        row = json.loads(line)
        if not row.get("in_grid") or row.get("quality") != "ok":
            continue
        epoch = parse_ts(row.get("occurred_at"))
        game_id = row.get("game_id")
        player_id = row.get("player_id")
        ability = row.get("ability")
        if epoch is None or not game_id or not player_id or not ability:
            continue
        casts.append((epoch, str(game_id), str(player_id), str(ability)))
    casts.sort(key=lambda item: item[0])
    return casts


def read_envelopes(path: str | Path) -> Iterator[dict[str, Any]]:
    """Stream feed envelopes that mention a tracked event type."""
    for line in _iter_zstd_lines(path):
        if not any(needle in line for needle in ENVELOPE_NEEDLES):
            continue
        yield json.loads(line)
