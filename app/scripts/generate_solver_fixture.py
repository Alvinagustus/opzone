"""Regenerate app/tests/fixtures/python-solver-matrix.json.

Runs the reference implementation in pipeline/geometry.py over the committed
bundle slices so the TypeScript solver is pinned against the Python product
contract. Run from the repo root with the pipeline virtualenv:

    tools/venv/bin/python app/scripts/generate_solver_fixture.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = APP_DIR.parent
sys.path.insert(0, str(REPO_ROOT))

from pipeline.geometry import find_optimal_smokes

BUNDLE = APP_DIR / 'public' / 'data' / 'opzone_bundle.json'
OUT = APP_DIR / 'tests' / 'fixtures' / 'python-solver-matrix.json'

SLICES = [
    ('all-haven-defense', None, 'haven', 'defense', 'all'),
    ('all-ascent-defense', None, 'ascent', 'defense', 'all'),
    ('all-split-defense', None, 'split', 'defense', 'all'),
    ('all-icebox-defense', None, 'icebox', 'defense', 'all'),
    ('all-split-attack', None, 'split', 'attack', 'all'),
    ('c9-pearl-defense', '79', 'pearl', 'defense', 'all'),
    ('c9gc-haven-defense', '3429', 'haven', 'defense', 'all'),
    ('c9-haven-defense-early', '79', 'haven', 'defense', 'early'),
]
RADII = [410, 450, 475]
KS = [1, 2]
EXTRA_GRIDS = [50, 25]


def main() -> None:
    raw = json.loads(BUNDLE.read_text())
    index = {name: position for position, name in enumerate(raw['field_order']['kills'])}

    def select(team: str | None, map_name: str, side: str, phase: str):
        segments = []
        for row in raw['kills']:
            if row[index['map']] != map_name or row[index['side']] != side:
                continue
            if team is not None and row[index['team_id']] != team:
                continue
            clock = row[index['clock_s']]
            if phase == 'early' and not clock < 20:
                continue
            if phase == 'mid' and not 20 <= clock < 45:
                continue
            if phase == 'late' and not clock >= 45:
                continue
            segments.append(
                (
                    (float(row[index['op_x']]), float(row[index['op_y']])),
                    (float(row[index['vic_x']]), float(row[index['vic_y']])),
                )
            )
        return segments

    cases = []
    for name, team, map_name, side, phase in SLICES:
        segments = select(team, map_name, side, phase)
        for radius in RADII:
            for k in KS:
                chosen = find_optimal_smokes(segments, radius, k=k)
                cases.append(
                    {
                        'slice': name,
                        'sightlines': len(segments),
                        'radius': radius,
                        'k': k,
                        'chosen': [{'x': x, 'y': y} for x, y in chosen],
                    }
                )
    haven = select(None, 'haven', 'defense', 'all')
    for grid in EXTRA_GRIDS:
        for radius in (410, 450):
            for k in KS:
                chosen = find_optimal_smokes(haven, radius, k=k, grid=grid)
                cases.append(
                    {
                        'slice': 'all-haven-defense',
                        'sightlines': len(haven),
                        'radius': radius,
                        'k': k,
                        'grid': grid,
                        'chosen': [{'x': x, 'y': y} for x, y in chosen],
                    }
                )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({'cases': cases}, indent=2) + '\n')
    print(f'wrote {OUT} with {len(cases)} cases')


if __name__ == '__main__':
    main()
