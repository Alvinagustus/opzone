import { describe, expect, it } from 'vitest';
import {
  calloutLabel,
  clampGamePoint,
  clusterKeyFor,
  clusterKills,
  findOptimalSmokes,
  gameToMinimap,
  mapBounds,
  minimapToGame,
  nearestCalloutForGame,
  pointSegmentDistanceSq,
  roundHalfToEven,
  segmentIntersectsCircle,
  segmentIntersectsSegment,
  snapToGrid,
} from '../src/geometry';
import { findOptimalSmokesReference } from '../src/geometry-solver';
import type { MapMeta, Point } from '../src/types';
import { makeKill, makeMapMeta, SPLIT_TRANSFORM } from './fixtures/records';

const kill = makeKill;

describe('coordinate transform', () => {
  it('matches the pipeline reference case', () => {
    const uv = gameToMinimap(-3450, -10050, SPLIT_TRANSFORM);
    expect(uv.u).toBeCloseTo(-10050 * 7.8e-05 + 0.842188, 12);
    expect(uv.v).toBeCloseTo(-3450 * -7.8e-05 + 0.697578, 12);
    expect(uv.u).toBeGreaterThanOrEqual(0);
    expect(uv.u).toBeLessThanOrEqual(1);
    expect(uv.v).toBeGreaterThanOrEqual(0);
    expect(uv.v).toBeLessThanOrEqual(1);
  });

  it('inverts cleanly', () => {
    const uv = gameToMinimap(1000, 2000, SPLIT_TRANSFORM);
    const back = minimapToGame(uv.u, uv.v, SPLIT_TRANSFORM);
    expect(back.x).toBeCloseTo(1000, 6);
    expect(back.y).toBeCloseTo(2000, 6);
  });

  it('computes map bounds and clamps points', () => {
    const bounds = mapBounds(SPLIT_TRANSFORM);
    expect(bounds.minX).toBeLessThan(bounds.maxX);
    expect(bounds.minY).toBeLessThan(bounds.maxY);
    const clamped = clampGamePoint({ x: 1e9, y: -1e9 }, SPLIT_TRANSFORM);
    expect(clamped.x).toBe(bounds.maxX);
    expect(clamped.y).toBe(bounds.minY);
  });
});

describe('circle vs segment', () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 100, y: 0 };

  it('detects a segment passing through the center', () => {
    expect(segmentIntersectsCircle(p1, p2, { x: 50, y: 0 }, 10)).toBe(true);
  });

  it('counts exact tangency as blocked', () => {
    expect(segmentIntersectsCircle(p1, p2, { x: 50, y: 10 }, 10)).toBe(true);
    expect(segmentIntersectsCircle(p1, p2, { x: 50, y: 10.1 }, 10)).toBe(false);
  });

  it('counts segments ending inside the circle', () => {
    expect(segmentIntersectsCircle(p1, p2, { x: -5, y: 0 }, 10)).toBe(true);
    expect(segmentIntersectsCircle(p1, p2, { x: 110, y: 0 }, 10)).toBe(true);
  });

  it('handles a degenerate zero-length segment', () => {
    const point = { x: 10, y: 10 };
    expect(segmentIntersectsCircle(point, point, { x: 15, y: 10 }, 5)).toBe(true);
    expect(segmentIntersectsCircle(point, point, { x: 15.001, y: 10 }, 5)).toBe(false);
    expect(pointSegmentDistanceSq({ x: 15, y: 10 }, point, point)).toBeCloseTo(25, 12);
  });

  it('rejects a negative radius', () => {
    expect(() => segmentIntersectsCircle(p1, p2, { x: 0, y: 0 }, -1)).toThrow();
  });
});

describe('segment vs segment', () => {
  const intersects = segmentIntersectsSegment;

  it('detects a proper crossing', () => {
    expect(intersects({ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 100, y: 0 })).toBe(
      true,
    );
  });

  it('detects a shared endpoint', () => {
    expect(intersects({ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 })).toBe(
      true,
    );
  });

  it('detects a T touch and collinear overlap', () => {
    expect(intersects({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 })).toBe(
      true,
    );
    expect(intersects({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }, { x: 150, y: 0 })).toBe(
      true,
    );
    expect(intersects({ x: 20, y: 0 }, { x: 80, y: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(
      true,
    );
  });

  it('returns false for disjoint and parallel segments', () => {
    expect(intersects({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 })).toBe(
      false,
    );
    expect(intersects({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 10 }, { x: 100, y: 10 })).toBe(
      false,
    );
  });
});

describe('grid snapping', () => {
  it('rounds half to even like Python round()', () => {
    expect(roundHalfToEven(0.5)).toBe(0);
    expect(roundHalfToEven(1.5)).toBe(2);
    expect(roundHalfToEven(2.5)).toBe(2);
    expect(roundHalfToEven(-0.5)).toBe(0);
    expect(roundHalfToEven(-1.5)).toBe(-2);
    expect(roundHalfToEven(2.4)).toBe(2);
    expect(roundHalfToEven(-2.6)).toBe(-3);
  });

  it('snaps to the 100 unit lattice', () => {
    expect(snapToGrid(50, 0, 100)).toEqual({ x: 0, y: 0 });
    expect(snapToGrid(150, 0, 100)).toEqual({ x: 200, y: 0 });
    expect(snapToGrid(0, 50, 100)).toEqual({ x: 0, y: 0 });
    expect(snapToGrid(1234, -1266, 100)).toEqual({ x: 1200, y: -1300 });
    expect(snapToGrid(12.5, 12.5, 0)).toEqual({ x: 12.5, y: 12.5 });
    expect(Object.is(snapToGrid(50, 0, 100).x, -0)).toBe(false);
  });
});

describe('Auto-Solver', () => {
  const clusterA = [0, 100, 200].map((y) => [
    { x: 0, y },
    { x: 2000, y },
  ] as [{ x: number; y: number }, { x: number; y: number }]);
  const clusterB: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: 0, y: 5000 },
    { x: 2000, y: 5000 },
  ];
  const segments = [...clusterA, clusterB];

  it('picks the densest cluster for k=1', () => {
    const chosen = findOptimalSmokes(segments, 410, 1);
    expect(chosen).toEqual([{ x: 500, y: 0 }]);
  });

  it('covers a second cluster for k=2', () => {
    const chosen = findOptimalSmokes(segments, 410, 2);
    expect(chosen).toEqual([
      { x: 500, y: 0 },
      { x: 500, y: 5000 },
    ]);
    expect(chosen[0]).toEqual(findOptimalSmokes(segments, 410, 1)[0]);
  });

  it('is deterministic across repeated runs', () => {
    const first = findOptimalSmokes(segments, 410, 2);
    const second = findOptimalSmokes(segments, 410, 2);
    expect(second).toEqual(first);
  });

  it('breaks equal-coverage ties to the lexicographically smallest candidate', () => {
    const tie = [0, 100, 5000, 5100].map((y) => [
      { x: 0, y },
      { x: 2000, y },
    ] as [{ x: number; y: number }, { x: number; y: number }]);
    expect(findOptimalSmokes(tie, 410, 1)).toEqual([{ x: 500, y: 0 }]);
  });

  it('returns an empty list when there are no segments', () => {
    expect(findOptimalSmokes([], 410, 2)).toEqual([]);
  });

  it('returns an empty list when nothing can be covered', () => {
    const zeroLength = [[{ x: 10, y: 10 }, { x: 10, y: 10 }]] as [
      { x: number; y: number },
      { x: number; y: number },
    ][];
    expect(findOptimalSmokes(zeroLength, 5, 1)).toEqual([]);
  });

  it('rejects invalid input', () => {
    expect(() => findOptimalSmokes(segments, 410, 0)).toThrow();
    expect(() => findOptimalSmokes(segments, -1, 1)).toThrow();
    expect(() => findOptimalSmokes(segments, Number.NaN, 1)).toThrow();
  });
});

describe('Auto-Solver exact parity against the reference loop', () => {
  function lcg(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return state / 0x7fffffff;
    };
  }

  function randomSegments(rand: () => number, count: number): [{ x: number; y: number }, { x: number; y: number }][] {
    const out: [{ x: number; y: number }, { x: number; y: number }][] = [];
    for (let i = 0; i < count; i++) {
      const ax = Math.round((rand() - 0.5) * 8000);
      const ay = Math.round((rand() - 0.5) * 8000);
      let bx = Math.round((rand() - 0.5) * 8000);
      let by = Math.round((rand() - 0.5) * 8000);
      if (rand() < 0.1) {
        bx = ax;
        by = ay;
      }
      out.push([{ x: ax, y: ay }, { x: bx, y: by }]);
    }
    return out;
  }

  it('matches the reference on a deterministic random matrix', () => {
    const rand = lcg(20261224);
    const radii = [0, 5, 100, 410, 475, 1234.5];
    const grids = [100, 50, 25];
    let cases = 0;
    for (let trial = 0; trial < 120; trial++) {
      const segs = randomSegments(rand, 1 + Math.floor(rand() * 40));
      const radius = radii[Math.floor(rand() * radii.length)];
      const k = 1 + Math.floor(rand() * 3);
      const grid = grids[Math.floor(rand() * grids.length)];
      expect(findOptimalSmokes(segs, radius, k, grid)).toEqual(
        findOptimalSmokesReference(segs, radius, k, grid),
      );
      cases++;
    }
    expect(cases).toBe(120);
  });

  it('matches the reference on edge geometry', () => {
    const pointSegments: [Point, Point][] = [
      [{ x: 10, y: 10 }, { x: 10, y: 10 }],
      [{ x: 5000, y: 5000 }, { x: 5000, y: 5000 }],
    ];
    expect(findOptimalSmokes(pointSegments, 5, 1)).toEqual(
      findOptimalSmokesReference(pointSegments, 5, 1),
    );
    expect(findOptimalSmokes(pointSegments, 5, 1)).toEqual([{ x: 5000, y: 5000 }]);

    const horizontal: [Point, Point][] = [
      [{ x: 0, y: 0 }, { x: 2000, y: 0 }],
      [{ x: 0, y: 100 }, { x: 2000, y: 100 }],
    ];
    const vertical: [Point, Point][] = [
      [{ x: 0, y: 0 }, { x: 0, y: 2000 }],
      [{ x: 100, y: 0 }, { x: 100, y: 2000 }],
    ];
    for (const radius of [0, 50, 410, 475]) {
      for (const k of [1, 2]) {
        expect(findOptimalSmokes(horizontal, radius, k)).toEqual(
          findOptimalSmokesReference(horizontal, radius, k),
        );
        expect(findOptimalSmokes(vertical, radius, k)).toEqual(
          findOptimalSmokesReference(vertical, radius, k),
        );
      }
    }

    const fractional: [Point, Point][] = [
      [{ x: 0.25, y: 0.25 }, { x: 1000.75, y: 0.25 }],
      [{ x: 50.5, y: 0.5 }, { x: 50.5, y: 1000.5 }],
    ];
    for (const grid of [0, 1, 25, 100]) {
      expect(findOptimalSmokes(fractional, 410, 2, grid)).toEqual(
        findOptimalSmokesReference(fractional, 410, 2, grid),
      );
    }
  });

  it('snaps ties half to even exactly like the reference', () => {
    const tieSegments: [{ x: number; y: number }, { x: number; y: number }][] = [
      [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      [{ x: 0, y: 100 }, { x: 100, y: 100 }],
    ];
    // Candidate points sit at 25, 50, 75 on both rows; ties must pick the
    // lexicographically smallest snapped point.
    const fast: Point[] = findOptimalSmokes(tieSegments, 410, 1);
    const reference: Point[] = findOptimalSmokesReference(tieSegments, 410, 1);
    expect(fast).toEqual(reference);
    expect(fast).toEqual([{ x: 0, y: 0 }]);
    expect(Object.is(fast[0].x, -0)).toBe(false);
    expect(Object.is(fast[0].y, -0)).toBe(false);
  });

  it('falls back to the reference for non-lattice inputs', () => {
    const segs: [Point, Point][] = [
      [{ x: 0, y: 0 }, { x: 1000, y: 500 }],
      [{ x: 0, y: 100 }, { x: 1000, y: 600 }],
    ];
    for (const grid of [0, -100]) {
      expect(findOptimalSmokes(segs, 410, 2, grid)).toEqual(
        findOptimalSmokesReference(segs, 410, 2, grid),
      );
    }
    const nonFinite: [Point, Point][] = [[{ x: Number.NaN, y: 0 }, { x: 1000, y: 0 }]];
    expect(findOptimalSmokes(nonFinite, 410, 1)).toEqual(
      findOptimalSmokesReference(nonFinite, 410, 1),
    );
  });

  it('returns the same pick as the reference when nothing can be covered', () => {
    const segs: [Point, Point][] = [[{ x: 10, y: 10 }, { x: 10, y: 10 }]];
    expect(findOptimalSmokes(segs, 1, 2)).toEqual([]);
    expect(findOptimalSmokesReference(segs, 1, 2)).toEqual([]);
  });
});

describe('callout lookup', () => {
  const mapMeta: MapMeta = makeMapMeta({
    callouts: [
      { name: 'Mid', region: 'A', x: 0, y: 0, u: 0.5, v: 0.5 },
      { name: 'Garden', region: 'B', x: 0, y: 0, u: 0.2, v: 0.8 },
    ],
  });

  it('finds the nearest callout', () => {
    expect(nearestCalloutForGame(mapMeta, 0, 0)?.callout.name).toBe('Mid');
    expect(nearestCalloutForGame(mapMeta, -1313, -8233)?.callout.name).toBe('Garden');
  });

  it('labels region in parentheses', () => {
    expect(calloutLabel(mapMeta.callouts[0])).toBe('Mid (A)');
    expect(calloutLabel({ ...mapMeta.callouts[0], region: '' })).toBe('Mid');
  });
});

describe('kill clustering', () => {
  it('uses player, side and a 500 unit grid cell as the key', () => {
    expect(clusterKeyFor('Alpha', 'defense', 499, 1)).toBe('Alpha|defense|0|0');
    expect(clusterKeyFor('Alpha', 'defense', 500, 1)).toBe('Alpha|defense|1|0');
    expect(clusterKeyFor('Alpha', 'attack', 100, 100)).toBe('Alpha|attack|0|0');
  });

  it('keeps one player context per cluster and averages anchor positions', () => {
    const kills = [
      kill({ player: 'Alpha', op_x: 100, op_y: 100 }),
      kill({ player: 'Alpha', op_x: 300, op_y: 200 }),
      kill({ player: 'Bravo', op_x: 200, op_y: 200 }),
      kill({ player: 'Alpha', op_x: 900, op_y: 100, side: 'attack' }),
    ];
    const clusters = clusterKills(kills);
    expect(clusters).toHaveLength(3);
    const alpha = clusters.find((item) => item.player === 'Alpha' && item.side === 'defense');
    expect(alpha?.count).toBe(2);
    expect(alpha?.x).toBe(200);
    expect(alpha?.y).toBe(150);
    const bravo = clusters.find((item) => item.player === 'Bravo');
    expect(bravo?.count).toBe(1);
    const alphaAttack = clusters.find((item) => item.player === 'Alpha' && item.side === 'attack');
    expect(alphaAttack?.count).toBe(1);
  });
});
