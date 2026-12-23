"""Coordinate calibration and 2D counter-smoke geometry for OpZone.

Game coordinates use VALORANT Unreal units (1 unit = 1 cm, 100 units = 1 m).
Minimap coordinates are normalized to [0, 1] and follow the transforms
published by valorant-api.com. All functions are deterministic.
"""
from __future__ import annotations

from typing import Mapping, Sequence

Point = tuple[float, float]
Segment = tuple[Point, Point]

DEFAULT_GRID = 100.0
_EPS = 1e-9


def game_to_minimap(x: float, y: float, map_meta: Mapping[str, float]) -> Point:
    """Convert in-game (x, y) to normalized minimap (u, v)."""
    u = y * map_meta["x_multiplier"] + map_meta["x_scalar_to_add"]
    v = x * map_meta["y_multiplier"] + map_meta["y_scalar_to_add"]
    return u, v


def _point_segment_distance_sq(point: Point, p1: Point, p2: Point) -> float:
    px, py = point
    x1, y1 = p1
    x2, y2 = p2
    dx = x2 - x1
    dy = y2 - y1
    denom = dx * dx + dy * dy
    if denom == 0.0:
        return (px - x1) ** 2 + (py - y1) ** 2
    t = ((px - x1) * dx + (py - y1) * dy) / denom
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    cx = x1 + t * dx
    cy = y1 + t * dy
    return (px - cx) ** 2 + (py - cy) ** 2


def segment_intersects_circle(
    p1: Point, p2: Point, center: Point, radius: float
) -> bool:
    """True when the closed sightline segment meets the closed smoke circle."""
    if radius < 0:
        raise ValueError("radius must be non-negative")
    return _point_segment_distance_sq(center, p1, p2) <= radius * radius


def _cross(a: Point, b: Point, c: Point) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _on_segment(a: Point, point: Point, b: Point) -> bool:
    return (
        min(a[0], b[0]) - _EPS <= point[0] <= max(a[0], b[0]) + _EPS
        and min(a[1], b[1]) - _EPS <= point[1] <= max(a[1], b[1]) + _EPS
    )


def segment_intersects_segment(
    p1: Point, p2: Point, w1: Point, w2: Point
) -> bool:
    """True when two closed 2D segments cross, touch, or overlap."""
    d1 = _cross(w1, w2, p1)
    d2 = _cross(w1, w2, p2)
    d3 = _cross(p1, p2, w1)
    d4 = _cross(p1, p2, w2)

    if ((d1 > _EPS and d2 < -_EPS) or (d1 < -_EPS and d2 > _EPS)) and (
        (d3 > _EPS and d4 < -_EPS) or (d3 < -_EPS and d4 > _EPS)
    ):
        return True
    if abs(d1) <= _EPS and _on_segment(w1, p1, w2):
        return True
    if abs(d2) <= _EPS and _on_segment(w1, p2, w2):
        return True
    if abs(d3) <= _EPS and _on_segment(p1, w1, p2):
        return True
    if abs(d4) <= _EPS and _on_segment(p1, w2, p2):
        return True
    return False


def _snap_point(x: float, y: float, grid: float) -> Point:
    if grid <= 0:
        return x, y
    return round(x / grid) * grid, round(y / grid) * grid


def find_optimal_smokes(
    segments: Sequence[Segment],
    radius: float,
    k: int = 1,
    grid: float = DEFAULT_GRID,
) -> list[Point]:
    """Greedily pick up to k smoke centers that cover the most sightlines.

    Candidates sit at the quarter, middle, and three-quarter points of every
    uncovered sightline, snapped to a ``grid``-unit lattice. Ties break to the
    lexicographically smallest candidate so repeated runs are deterministic.
    """
    if k < 1:
        raise ValueError("k must be at least 1")
    if radius < 0:
        raise ValueError("radius must be non-negative")
    sightlines: list[Segment] = [
        (
            (float(segment[0][0]), float(segment[0][1])),
            (float(segment[1][0]), float(segment[1][1])),
        )
        for segment in segments
    ]
    remaining = list(range(len(sightlines)))
    chosen: list[Point] = []

    for _ in range(k):
        if not remaining:
            break
        candidates: set[Point] = set()
        for index in remaining:
            p1, p2 = sightlines[index]
            for t in (0.25, 0.5, 0.75):
                x = p1[0] + (p2[0] - p1[0]) * t
                y = p1[1] + (p2[1] - p1[1]) * t
                candidates.add(_snap_point(x, y, grid))

        best_center: Point | None = None
        best_covered: list[int] = []
        for center in sorted(candidates):
            covered = [
                index
                for index in remaining
                if segment_intersects_circle(
                    sightlines[index][0], sightlines[index][1], center, radius
                )
            ]
            if len(covered) > len(best_covered):
                best_center = center
                best_covered = covered

        if best_center is None or not best_covered:
            break
        chosen.append(best_center)
        covered_set = set(best_covered)
        remaining = [index for index in remaining if index not in covered_set]

    return chosen
