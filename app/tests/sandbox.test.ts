import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NUDGE_STEP, NUDGE_STEP_LARGE } from '../src/constants';
import {
  computeBlockStats,
  emptyBlockStats,
  formatPercent,
  utilityBlocksSegment,
} from '../src/data/stats';
import {
  createPlacedUtility,
  metersLabel,
  UTILITY_TYPE_MAP,
  utilityMetaLabel,
  wallLength,
} from '../src/data/utilities';
import { optimizeSmokes } from '../src/data/solver';
import { gameToMinimap, minimapToGame } from '../src/geometry';
import { applyFilters, nudgeForKey, nudgeUtility } from '../src/state';
import type { Filters, MapsFile } from '../src/types';
import { makeKill, makeSmoke, makeTestMap, makeWall } from './fixtures/records';

const MAP_META = makeTestMap();

describe('keyboard nudging', () => {
  const { maps } = JSON.parse(
    fs.readFileSync(new URL('../public/data/maps.json', import.meta.url), 'utf-8'),
  ) as MapsFile;
  const mirrored = { ...MAP_META, x_multiplier: -0.0001, y_multiplier: 0.0001 };

  it.each([
    { key: 'ArrowRight', du: 1, dv: 0 },
    { key: 'ArrowLeft', du: -1, dv: 0 },
    { key: 'ArrowDown', du: 0, dv: 1 },
    { key: 'ArrowUp', du: 0, dv: -1 },
  ])('moves $key in screen coordinates with and without Shift', ({ key, du, dv }) => {
    for (const map of [...maps, mirrored]) {
      const center = minimapToGame(0.5, 0.5, map);
      for (const shiftKey of [false, true]) {
        const step = shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
        const smoke = makeSmoke(center.x, center.y, 410);
        const { dx, dy } = nudgeForKey(key, shiftKey, map)!;
        nudgeUtility(smoke, dx, dy, map);
        const { u, v } = gameToMinimap(smoke.x, smoke.y, map);
        expect(u, map.key).toBeCloseTo(0.5 + du * step * Math.abs(map.x_multiplier), 10);
        expect(v, map.key).toBeCloseTo(0.5 + dv * step * Math.abs(map.y_multiplier), 10);
      }
    }
  });
});

describe('utility placement across filters', () => {
  const filters: Filters = { team: 'all', map: 'split', side: 'defense', player: 'all', phase: 'all' };

  it('clears placements and selection when switching maps', () => {
    const utilities = [makeSmoke(0, 0, 410), makeWall(0, 0, 0, 1000, { id: 2 })];
    const state = { filters, utilities, selectedUtilityId: 2 };
    applyFilters(state, { ...filters, map: 'haven' });
    expect(state.filters.map).toBe('haven');
    expect(state.utilities).toEqual([]);
    expect(state.selectedUtilityId).toBeNull();
  });

  it.each<Partial<Filters>>([
    { team: '79' },
    { side: 'attack' },
    { player: 'Alpha' },
    { phase: 'early' },
  ])('keeps placements and selection on the same map for %o', (change) => {
    const smoke = makeSmoke(0, 0, 410);
    const state = { filters, utilities: [smoke], selectedUtilityId: smoke.id };
    const next = { ...filters, ...change };
    applyFilters(state, next);
    expect(state.filters).toEqual(next);
    expect(state.utilities).toEqual([smoke]);
    expect(state.selectedUtilityId).toBe(smoke.id);
  });
});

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
    if (placed.kind !== 'wall') {
      return;
    }
    expect(placed.ax).toBe(1000);
    expect(placed.bx).toBe(1000);
    expect(placed.ay).toBe(0);
    expect(placed.by).toBe(2000);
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
    expect(placed.kind).toBe('wall');
    if (placed.kind !== 'wall') {
      return;
    }
    expect(placed.ay).toBeGreaterThanOrEqual(-5000);
    expect(placed.by).toBeLessThanOrEqual(5000);
    expect(placed.by - placed.ay).toBeCloseTo(2000, 6);
  });
});

describe('utility palette meta', () => {
  it('formats metres with the right decimals and no trailing zeros', () => {
    expect(metersLabel(410)).toBe('4.1m');
    expect(metersLabel(450)).toBe('4.5m');
    expect(metersLabel(475)).toBe('4.75m');
    expect(metersLabel(105)).toBe('1.05m');
    expect(metersLabel(1000)).toBe('10m');
  });

  it('uses a compact "4.1m (410u)" subtitle for circular types', () => {
    expect(utilityMetaLabel(UTILITY_TYPE_MAP['omen-dark-cover'])).toBe('4.1m (410u)');
    expect(utilityMetaLabel(UTILITY_TYPE_MAP['brimstone-sky-smoke'])).toBe('4.1m (410u)');
    expect(utilityMetaLabel(UTILITY_TYPE_MAP['viper-poison-cloud'])).toBe('4.5m (450u)');
    expect(utilityMetaLabel(UTILITY_TYPE_MAP['harbor-cove'])).toBe('4.5m (450u)');
    expect(utilityMetaLabel(UTILITY_TYPE_MAP['astra-nebula'])).toBe('4.75m (475u)');
  });

  it('keeps a clear wall subtitle', () => {
    expect(utilityMetaLabel(UTILITY_TYPE_MAP['viper-toxic-screen'])).toBe(
      'Wall segment, 2 draggable ends',
    );
  });
});

describe('blocking stats', () => {
  it('blocks sightlines with the circle radius rule', () => {
    const kills = [
      makeKill(),
      makeKill({ op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 }),
    ];
    const placer = makeSmoke(500, 400, 410);
    const stats = computeBlockStats(kills, [placer]);
    expect(stats.activeKills).toBe(2);
    expect(stats.blockedKills).toBe(1);
    expect(stats.blocked).toEqual([true, false]);
    expect(stats.deniedPercent).toBeCloseTo(50, 10);
  });

  it('blocks sightlines with a wall segment', () => {
    const kills = [
      makeKill(),
      makeKill({ op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 }),
    ];
    const blocker = makeWall(500, -500, 500, 500);
    const stats = computeBlockStats(kills, [blocker]);
    expect(stats.blockedKills).toBe(1);
    expect(stats.blocked).toEqual([true, false]);
  });

  it('counts a sightline once even when several utilities hit it', () => {
    const kills = [makeKill()];
    const stats = computeBlockStats(kills, [
      makeSmoke(300, 0, 410, { id: 1 }),
      makeSmoke(700, 0, 410, { id: 2 }),
    ]);
    expect(stats.blockedKills).toBe(1);
    expect(stats.perUtility).toEqual([1, 1]);
  });

  it('shows 0% when there are no active kills', () => {
    const stats = computeBlockStats([], [makeSmoke(0, 0, 410)]);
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
    expect(utilityBlocksSegment(makeSmoke(500, 10, 10), { x: 0, y: 0 }, { x: 1000, y: 0 })).toBe(
      true,
    );
    expect(utilityBlocksSegment(makeSmoke(500, 11, 10), { x: 0, y: 0 }, { x: 1000, y: 0 })).toBe(
      false,
    );
    expect(
      utilityBlocksSegment(makeWall(500, -100, 500, 100), { x: 0, y: 0 }, { x: 1000, y: 0 }),
    ).toBe(true);
  });
});

describe('solver integration', () => {
  it('matches the greedy reference on a small fixture', () => {
    const kills = [0, 100, 200, 5000].map((y) =>
      makeKill({ op_x: 0, op_y: y, vic_x: 2000, vic_y: y }),
    );
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: 500, y: 0 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: 500, y: 0 },
      { x: 500, y: 5000 },
    ]);
  });
});
