import { describe, expect, it } from 'vitest';
import {
  computeBlockStats,
  emptyBlockStats,
  formatPercent,
  utilityBlocksSegment,
} from '../src/data/stats';
import { createPlacedUtility, UTILITY_TYPE_MAP, wallLength } from '../src/data/utilities';
import { optimizeSmokes } from '../src/data/solver';
import type { KillRecord, MapMeta, PlacedUtility } from '../src/types';

const MAP_META = {
  uuid: 'u1',
  name: 'Test Map',
  key: 'test',
  map_url: '',
  minimap_url: '',
  x_multiplier: 0.0001,
  y_multiplier: -0.0001,
  x_scalar_to_add: 0.5,
  y_scalar_to_add: 0.5,
  callouts: [],
} as unknown as MapMeta;

function kill(overrides: Partial<KillRecord>): KillRecord {
  return {
    series_id: '1',
    round_id: 'round-1',
    clock_s: 10,
    map: 'test',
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

function smoke(x: number, y: number, radius: number, id = 1): PlacedUtility {
  return {
    id,
    typeId: 'omen-dark-cover',
    kind: 'circle',
    x,
    y,
    radius,
    ax: x,
    ay: y,
    bx: x,
    by: y,
  };
}

function wall(ax: number, ay: number, bx: number, by: number, id = 1): PlacedUtility {
  return {
    id,
    typeId: 'viper-toxic-screen',
    kind: 'wall',
    x: (ax + bx) / 2,
    y: (ay + by) / 2,
    radius: 0,
    ax,
    ay,
    bx,
    by,
  };
}

describe('utility radii', () => {
  it('uses the exact game-unit radii', () => {
    expect(UTILITY_TYPE_MAP['omen-dark-cover'].radius).toBe(410);
    expect(UTILITY_TYPE_MAP['brimstone-sky-smoke'].radius).toBe(410);
    expect(UTILITY_TYPE_MAP['viper-poison-cloud'].radius).toBe(450);
    expect(UTILITY_TYPE_MAP['harbor-cove'].radius).toBe(450);
    expect(UTILITY_TYPE_MAP['astra-nebula'].radius).toBe(475);
    expect(UTILITY_TYPE_MAP['viper-toxic-screen'].kind).toBe('wall');
    expect(UTILITY_TYPE_MAP['viper-toxic-screen'].radius).toBeNull();
  });

  it('creates a default wall centered on the clicked point', () => {
    const placed = createPlacedUtility(UTILITY_TYPE_MAP['viper-toxic-screen'], 1000, 1000, 7, MAP_META);
    expect(placed.kind).toBe('wall');
    expect(placed.ax).toBe(1000);
    expect(placed.bx).toBe(1000);
    expect(placed.ay).toBe(0);
    expect(placed.by).toBe(2000);
    expect(placed.x).toBe(1000);
    expect(placed.y).toBe(1000);
    expect(wallLength(placed)).toBe(2000);
  });

  it('shifts the default wall inward near a map edge', () => {
    const placed = createPlacedUtility(
      UTILITY_TYPE_MAP['viper-toxic-screen'],
      0,
      MAP_META.y_scalar_to_add / -MAP_META.y_multiplier,
      8,
      MAP_META,
    );
    expect(placed.ay).toBeGreaterThanOrEqual(-5000);
    expect(placed.by).toBeLessThanOrEqual(5000);
    expect(placed.by - placed.ay).toBeCloseTo(2000, 6);
  });
});

describe('blocking stats', () => {
  it('blocks sightlines with the circle radius rule', () => {
    const kills = [kill({}), kill({ op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 })];
    const placer = smoke(500, 400, 410);
    const stats = computeBlockStats(kills, [placer]);
    expect(stats.activeKills).toBe(2);
    expect(stats.blockedKills).toBe(1);
    expect(stats.blocked).toEqual([true, false]);
    expect(stats.deniedPercent).toBeCloseTo(50, 10);
  });

  it('blocks sightlines with a wall segment', () => {
    const kills = [kill({}), kill({ op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 })];
    const blocker = wall(500, -500, 500, 500);
    const stats = computeBlockStats(kills, [blocker]);
    expect(stats.blockedKills).toBe(1);
    expect(stats.blocked).toEqual([true, false]);
  });

  it('counts a sightline once even when several utilities hit it', () => {
    const kills = [kill({})];
    const stats = computeBlockStats(kills, [smoke(300, 0, 410, 1), smoke(700, 0, 410, 2)]);
    expect(stats.blockedKills).toBe(1);
    expect(stats.perUtility).toEqual([1, 1]);
  });

  it('shows 0% when there are no active kills', () => {
    const stats = computeBlockStats([], [smoke(0, 0, 410)]);
    expect(stats.activeKills).toBe(0);
    expect(stats.blockedKills).toBe(0);
    expect(stats.deniedPercent).toBe(0);
    expect(Number.isNaN(stats.deniedPercent)).toBe(false);
    expect(Number.isFinite(stats.deniedPercent)).toBe(true);
  });

  it('exposes an empty default', () => {
    expect(emptyBlockStats()).toEqual({
      activeKills: 0,
      blockedKills: 0,
      deniedPercent: 0,
      blocked: [],
      perUtility: [],
      utilityCount: 0,
    });
  });

  it('formats percentages without NaN or Infinity', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(Number.NaN)).toBe('0%');
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe('0%');
    expect(formatPercent(33.333)).toBe('33.3%');
  });

  it('checks a single utility against a segment', () => {
    expect(utilityBlocksSegment(smoke(500, 10, 10), { x: 0, y: 0 }, { x: 1000, y: 0 })).toBe(true);
    expect(utilityBlocksSegment(smoke(500, 11, 10), { x: 0, y: 0 }, { x: 1000, y: 0 })).toBe(false);
    expect(utilityBlocksSegment(wall(500, -100, 500, 100), { x: 0, y: 0 }, { x: 1000, y: 0 })).toBe(
      true,
    );
  });
});

describe('solver integration', () => {
  it('matches the greedy reference on a small fixture', () => {
    const kills = [0, 100, 200, 5000].map((y) =>
      kill({ op_x: 0, op_y: y, vic_x: 2000, vic_y: y }),
    );
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: 500, y: 0 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: 500, y: 0 },
      { x: 500, y: 5000 },
    ]);
  });
});
