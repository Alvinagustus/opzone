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
import type { KillRecord, MapMeta } from '../src/types';

const SPLIT_TRANSFORM = {
  x_multiplier: 7.8e-05,
  y_multiplier: -7.8e-05,
  x_scalar_to_add: 0.842188,
  y_scalar_to_add: 0.697578,
};

function kill(overrides: Partial<KillRecord>): KillRecord {
  return {
    series_id: '1',
    round_id: 'round-1',
    clock_s: 10,
    map: 'split',
    side: 'defense',
    team_id: 't1',
    player: 'Alpha',
    agent: 'jett',
    op_x: 0,
    op_y: 0,
    vic_x: 1000,
    vic_y: 0,
    ...overrides,
  };
}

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

describe('callout lookup', () => {
  const mapMeta = {
    callouts: [
      { name: 'Mid', region: 'A', x: 0, y: 0, u: 0.5, v: 0.5 },
      { name: 'Garden', region: 'B', x: 0, y: 0, u: 0.2, v: 0.8 },
    ],
  } as unknown as MapMeta;

  it('finds the nearest callout', () => {
    const nearest = nearestCalloutForGame(mapMeta, 0, 0);
    expect(nearest?.callout.name).toBeTruthy();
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
