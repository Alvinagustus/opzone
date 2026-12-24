import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  chooseDefaultLanding,
  decodeBundleWithReport,
  KILL_FIELDS,
  DEATH_FIELDS,
  orderTeams,
  READABLE_SLICE_MAX_KILLS,
  READABLE_SLICE_MIN_KILLS,
} from '../src/data/bundle';
import { filterDeaths, filterKills } from '../src/data/filters';
import { computeBlockStats } from '../src/data/stats';
import { optimizeSmokes } from '../src/data/solver';
import { findOptimalSmokes, gameToMinimap } from '../src/geometry';
import { findOptimalSmokesReference } from '../src/geometry-solver';
import type { KillRecord, MapMeta, MapsFile, OpBundle, Point, RawBundle } from '../src/types';
import { makeSmoke, makeWall } from './fixtures/records';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const dataDir = path.join(repoRoot, 'app', 'public', 'data');
const mapsFile = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'maps.json'), 'utf-8'),
) as MapsFile;
const rawBundle = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'opzone_bundle.json'), 'utf-8'),
) as RawBundle;

const decoded = decodeBundleWithReport(rawBundle);
const bundle: OpBundle = decoded.bundle;
const maps = new Map<string, MapMeta>(mapsFile.maps.map((item) => [item.key, item]));

function smoke(x: number, y: number, radius: number) {
  return makeSmoke(x, y, radius);
}

describe('saved bundle decoding', () => {
  it('decodes every committed row', () => {
    expect(decoded.skippedKills).toBe(0);
    expect(decoded.skippedDeaths).toBe(0);
    expect(bundle.kills.length).toBe(bundle.meta.op_kills_count);
    expect(bundle.deaths.length).toBe(bundle.meta.op_deaths_count);
    expect(bundle.teams.length).toBe(160);
    expect(mapsFile.maps.length).toBe(13);
    expect(bundle.teams.find((team) => team.id === '79')?.name).toBe('Cloud9');
    expect(bundle.teams.find((team) => team.id === '3429')?.name).toBe('Cloud9 GC');
  });

  it('pins Cloud9 and Cloud9 GC first', () => {
    const ordered = orderTeams(bundle.teams);
    expect(ordered[0].name).toBe('Cloud9');
    expect(ordered[1].name).toBe('Cloud9 GC');
  });

  it('keeps every point inside [0, 1] after calibration', () => {
    for (const kill of bundle.kills) {
      const map = maps.get(kill.map) as MapMeta;
      for (const point of [
        gameToMinimap(kill.op_x, kill.op_y, map),
        gameToMinimap(kill.vic_x, kill.vic_y, map),
      ]) {
        expect(point.u).toBeGreaterThanOrEqual(0);
        expect(point.u).toBeLessThanOrEqual(1);
        expect(point.v).toBeGreaterThanOrEqual(0);
        expect(point.v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('rejects a bundle with missing field_order fields', () => {
    const broken = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    broken.field_order.kills = broken.field_order.kills.filter((name) => name !== 'op_x');
    expect(() => decodeBundleWithReport(broken)).toThrow(/missing required fields/);
    expect(KILL_FIELDS).toHaveLength(12);
    expect(DEATH_FIELDS).toHaveLength(12);
  });

  it('skips malformed rows instead of crashing', () => {
    const broken = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    broken.kills.push(['only', 'three']);
    broken.deaths.push([]);
    const report = decodeBundleWithReport(broken);
    expect(report.skippedKills).toBe(1);
    expect(report.skippedDeaths).toBe(1);
    expect(report.bundle.kills.length).toBe(bundle.kills.length);
  });

  it('rejects malformed meta instead of coercing it', () => {
    const missingMeta: Partial<RawBundle> = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    delete missingMeta.meta;
    expect(() => decodeBundleWithReport(missingMeta as RawBundle)).toThrow('Bundle meta is missing.');

    const badGeneratedAt = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    (badGeneratedAt.meta as { generated_at: unknown }).generated_at = 20261224;
    expect(() => decodeBundleWithReport(badGeneratedAt)).toThrow(
      'Bundle meta.generated_at must be a non-empty string.',
    );

    const badTimestamp = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    badTimestamp.meta.generated_at = '2026-12-23T15:02:20';
    expect(() => decodeBundleWithReport(badTimestamp)).toThrow(
      /ISO UTC timestamp ending in Z/,
    );

    const negativeCount = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    negativeCount.meta.series_count = -1;
    expect(() => decodeBundleWithReport(negativeCount)).toThrow(
      'Bundle meta.series_count must be a non-negative integer.',
    );

    const nonIntegerCount = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    (nonIntegerCount.meta as { op_kills_count: unknown }).op_kills_count = 1.5;
    expect(() => decodeBundleWithReport(nonIntegerCount)).toThrow(
      'Bundle meta.op_kills_count must be a non-negative integer.',
    );

    const stringCount = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    (stringCount.meta as { games_count: unknown }).games_count = '12';
    expect(() => decodeBundleWithReport(stringCount)).toThrow(
      'Bundle meta.games_count must be a non-negative integer.',
    );
  });

  it('skips kills and deaths with non-integer or non-finite coordinates', () => {
    const broken = JSON.parse(JSON.stringify(rawBundle)) as RawBundle;
    const killRow = [...broken.kills[0]];
    const opXIndex = broken.field_order.kills.indexOf('op_x');
    const fractionRow = [...killRow];
    fractionRow[opXIndex] = 123.5;
    const stringRow = [...killRow];
    stringRow[opXIndex] = '123';
    const nanRow = [...killRow];
    nanRow[opXIndex] = null;
    broken.kills.push(fractionRow, stringRow, nanRow);
    const deathRow = [...broken.deaths[0]];
    const xIndex = broken.field_order.deaths.indexOf('x');
    const fractionDeath = [...deathRow];
    fractionDeath[xIndex] = 10.25;
    const nullDeath = [...deathRow];
    nullDeath[xIndex] = null;
    broken.deaths.push(fractionDeath, nullDeath);
    const report = decodeBundleWithReport(broken);
    expect(report.skippedKills).toBe(3);
    expect(report.skippedDeaths).toBe(2);
    expect(report.bundle.kills.length).toBe(bundle.kills.length);
    expect(report.bundle.deaths.length).toBe(bundle.deaths.length);
    for (const kill of report.bundle.kills) {
      expect(Number.isInteger(kill.op_x)).toBe(true);
      expect(Number.isInteger(kill.op_y)).toBe(true);
      expect(Number.isInteger(kill.vic_x)).toBe(true);
      expect(Number.isInteger(kill.vic_y)).toBe(true);
    }
  });

  it('lands on Cloud9 pearl defense with a readable 17 sightline slice', () => {
    const landing = chooseDefaultLanding(bundle.teams, mapsFile.maps, bundle.kills);
    expect(landing).toEqual({ team: '79', map: 'pearl', side: 'defense', count: 17 });
    expect(landing.count).toBeGreaterThanOrEqual(READABLE_SLICE_MIN_KILLS);
    expect(landing.count).toBeLessThanOrEqual(READABLE_SLICE_MAX_KILLS);
    expect(maps.has(landing.map)).toBe(true);
    expect(bundle.teams.some((team) => team.id === landing.team)).toBe(true);
  });

  it('the landing filter returns a non-empty readable slice, not 1,342 lines', () => {
    const landing = chooseDefaultLanding(bundle.teams, mapsFile.maps, bundle.kills);
    const filters = {
      team: landing.team,
      map: landing.map,
      side: landing.side,
      player: 'all',
      phase: 'all' as const,
    };
    const kills = filterKills(bundle.kills, filters);
    expect(kills.length).toBeGreaterThan(0);
    expect(kills).toHaveLength(landing.count);
    expect(kills).toHaveLength(17);
    expect(kills.length).toBeLessThan(READABLE_SLICE_MAX_KILLS + 1);
    expect(kills.length).not.toBe(1342);
  });
});

describe('real slice counts', () => {
  it('Cloud9, pearl, defense, all phases', () => {
    const filters = { team: '79', map: 'pearl', side: 'defense' as const, player: 'all', phase: 'all' as const };
    const kills = filterKills(bundle.kills, filters);
    const deaths = filterDeaths(bundle.deaths, filters);
    expect(kills).toHaveLength(17);
    expect(deaths).toHaveLength(14);
  });

  it('Cloud9 GC, haven, defense, all phases', () => {
    const filters = { team: '3429', map: 'haven', side: 'defense' as const, player: 'all', phase: 'all' as const };
    expect(filterKills(bundle.kills, filters)).toHaveLength(11);
    expect(filterDeaths(bundle.deaths, filters)).toHaveLength(5);
  });

  it('an empty slice has zero counts and a safe 0%', () => {
    const filters = { team: '3429', map: 'bind', side: 'defense' as const, player: 'all', phase: 'all' as const };
    const kills = filterKills(bundle.kills, filters);
    const deaths = filterDeaths(bundle.deaths, filters);
    expect(kills).toHaveLength(0);
    expect(deaths).toHaveLength(0);
    const stats = computeBlockStats(kills, [smoke(0, 0, 410)]);
    expect(stats.deniedPercent).toBe(0);
    expect(stats.blockedKills).toBe(0);
  });

  it('split attack all corpus and phase buckets match the pipeline', () => {
    const base = { team: 'all', map: 'split', side: 'attack' as const, player: 'all' };
    expect(filterKills(bundle.kills, { ...base, phase: 'all' })).toHaveLength(186);
    expect(filterDeaths(bundle.deaths, { ...base, phase: 'all' })).toHaveLength(143);
    const early = filterKills(bundle.kills, { ...base, phase: 'early' });
    const mid = filterKills(bundle.kills, { ...base, phase: 'mid' });
    const late = filterKills(bundle.kills, { ...base, phase: 'late' });
    expect(early.length + mid.length + late.length).toBe(186);
  });
});

describe('parity with pipeline/geometry.py on the committed bundle', () => {
  it('Auto-Optimize matches Python for haven defense', () => {
    const kills: KillRecord[] = filterKills(bundle.kills, {
      team: 'all',
      map: 'haven',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    expect(kills).toHaveLength(1342);
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: -2600, y: -7800 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: -2600, y: -7800 },
      { x: 3600, y: -6200 },
    ]);
    expect(optimizeSmokes(kills, 450, 1)).toEqual([{ x: -2700, y: -8900 }]);
    expect(optimizeSmokes(kills, 450, 2)).toEqual([
      { x: -2700, y: -8900 },
      { x: 3700, y: -6500 },
    ]);
    expect(optimizeSmokes(kills, 475, 1)).toEqual([{ x: -2700, y: -8900 }]);
    expect(optimizeSmokes(kills, 475, 2)).toEqual([
      { x: -2700, y: -8900 },
      { x: 3800, y: -6500 },
    ]);
  });

  it('Auto-Optimize matches Python for Cloud9 pearl defense', () => {
    const kills = filterKills(bundle.kills, {
      team: '79',
      map: 'pearl',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: 3000, y: -4900 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: 3000, y: -4900 },
      { x: 7400, y: 4200 },
    ]);
    expect(optimizeSmokes(kills, 450, 2)).toEqual([
      { x: 3000, y: -4900 },
      { x: 6900, y: 4000 },
    ]);
    expect(optimizeSmokes(kills, 475, 2)).toEqual([
      { x: 3000, y: -4900 },
      { x: 7400, y: 4200 },
    ]);
  });

  it('Auto-Optimize matches Python for Cloud9 GC haven defense', () => {
    const kills = filterKills(bundle.kills, {
      team: '3429',
      map: 'haven',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: 6500, y: -9500 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: 6500, y: -9500 },
      { x: -1000, y: -8200 },
    ]);
    expect(optimizeSmokes(kills, 450, 2)).toEqual([
      { x: 6100, y: -9800 },
      { x: -1500, y: -8300 },
    ]);
  });

  it('Auto-Optimize matches Python for all split attack', () => {
    const kills = filterKills(bundle.kills, {
      team: 'all',
      map: 'split',
      side: 'attack',
      player: 'all',
      phase: 'all',
    });
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: -2600, y: -4800 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: -2600, y: -4800 },
      { x: 6300, y: -4500 },
    ]);
  });

  it('Auto-Optimize matches Python for Cloud9 haven defense 0 to 20 s', () => {
    const kills = filterKills(bundle.kills, {
      team: '79',
      map: 'haven',
      side: 'defense',
      player: 'all',
      phase: 'early',
    });
    expect(kills).toHaveLength(4);
    expect(optimizeSmokes(kills, 410, 1)).toEqual([{ x: 1600, y: -7300 }]);
    expect(optimizeSmokes(kills, 410, 2)).toEqual([
      { x: 1600, y: -7300 },
      { x: -2600, y: -9100 },
    ]);
  });

  it('blocked counts match the Python reference', () => {
    const haven = filterKills(bundle.kills, {
      team: 'all',
      map: 'haven',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    expect(computeBlockStats(haven, [smoke(1900, -7900, 410)]).blockedKills).toBe(119);
    expect(computeBlockStats(haven, [smoke(1900, -7900, 450)]).blockedKills).toBe(120);
    expect(computeBlockStats(haven, [smoke(1900, -7900, 475)]).blockedKills).toBe(122);
    expect(computeBlockStats(haven, [smoke(-2600, -7800, 410)]).blockedKills).toBe(184);
    expect(computeBlockStats(haven, [smoke(-2600, -7800, 450)]).blockedKills).toBe(185);
    expect(computeBlockStats(haven, [smoke(-2600, -7800, 475)]).blockedKills).toBe(186);
    expect(computeBlockStats(haven, [smoke(3600, -6200, 410)]).blockedKills).toBe(163);
    expect(computeBlockStats(haven, [smoke(3600, -6200, 450)]).blockedKills).toBe(170);
    expect(computeBlockStats(haven, [smoke(3600, -6200, 475)]).blockedKills).toBe(175);
    expect(computeBlockStats(haven, [smoke(0, 0, 410)]).blockedKills).toBe(0);
    const two = computeBlockStats(haven, [smoke(-2600, -7800, 410), smoke(3600, -6200, 410)]);
    expect(two.blockedKills).toBe(347);
    expect(two.activeKills).toBe(1342);
    expect(two.deniedPercent).toBeCloseTo((347 / 1342) * 100, 10);
  });

  it('wall blocked counts match the Python reference', () => {
    const haven = filterKills(bundle.kills, {
      team: 'all',
      map: 'haven',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    const wall = (ax: number, ay: number, bx: number, by: number) =>
      makeWall(ax, ay, bx, by, { id: 2 });
    expect(computeBlockStats(haven, [wall(0, -7900, 4000, -7900)]).blockedKills).toBe(230);
    expect(computeBlockStats(haven, [wall(0, -5000, 4000, -5000)]).blockedKills).toBe(64);
    expect(computeBlockStats(haven, [wall(-2000, -9000, 2000, -6000)]).blockedKills).toBe(169);
    const pearl = filterKills(bundle.kills, {
      team: '79',
      map: 'pearl',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    expect(computeBlockStats(pearl, [wall(0, -4900, 8000, -4900)]).blockedKills).toBe(5);
  });
});

describe('Auto-Solver parity matrix against the Python reference', () => {
  interface FixtureCase {
    slice: string;
    sightlines: number;
    radius: number;
    k: number;
    grid?: number;
    chosen: Point[];
  }

  interface SliceSpec {
    team: string;
    map: string;
    side: 'attack' | 'defense';
    phase: 'all' | 'early' | 'mid' | 'late';
  }

  const SLICES: Record<string, SliceSpec> = {
    'all-haven-defense': { team: 'all', map: 'haven', side: 'defense', phase: 'all' },
    'all-ascent-defense': { team: 'all', map: 'ascent', side: 'defense', phase: 'all' },
    'all-split-defense': { team: 'all', map: 'split', side: 'defense', phase: 'all' },
    'all-icebox-defense': { team: 'all', map: 'icebox', side: 'defense', phase: 'all' },
    'all-split-attack': { team: 'all', map: 'split', side: 'attack', phase: 'all' },
    'c9-pearl-defense': { team: '79', map: 'pearl', side: 'defense', phase: 'all' },
    'c9gc-haven-defense': { team: '3429', map: 'haven', side: 'defense', phase: 'all' },
    'c9-haven-defense-early': { team: '79', map: 'haven', side: 'defense', phase: 'early' },
  };

  const fixturePath = path.join(here, 'fixtures', 'python-solver-matrix.json');
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as { cases: FixtureCase[] };

  it('matches every Python reference case, including custom grids', () => {
    expect(fixture.cases.length).toBe(56);
    for (const item of fixture.cases) {
      const spec = SLICES[item.slice];
      expect(spec).toBeDefined();
      const kills = filterKills(bundle.kills, {
        team: spec.team,
        map: spec.map,
        side: spec.side,
        player: 'all',
        phase: spec.phase,
      });
      expect(kills).toHaveLength(item.sightlines);
      const segments = kills.map((kill) => [
        { x: kill.op_x, y: kill.op_y },
        { x: kill.vic_x, y: kill.vic_y },
      ] as [{ x: number; y: number }, { x: number; y: number }]);
      const grid = item.grid ?? 100;
      const result = findOptimalSmokes(segments, item.radius, item.k, grid);
      expect(result, `${item.slice} r=${item.radius} k=${item.k} grid=${grid}`).toEqual(
        item.chosen,
      );
      if (item.grid === undefined) {
        expect(optimizeSmokes(kills, item.radius, item.k as 1 | 2)).toEqual(item.chosen);
      }
    }
  });

  it('matches the reference loop on every real slice, radius and k', () => {
    const slices = Object.entries(SLICES).map(([name, spec]) => ({
      name,
      kills: filterKills(bundle.kills, {
        team: spec.team,
        map: spec.map,
        side: spec.side,
        player: 'all',
        phase: spec.phase,
      }),
    }));
    let cases = 0;
    for (const slice of slices) {
      const segments = slice.kills.map((kill) => [
        { x: kill.op_x, y: kill.op_y },
        { x: kill.vic_x, y: kill.vic_y },
      ] as [{ x: number; y: number }, { x: number; y: number }]);
      for (const radius of [410, 450, 475]) {
        for (const k of [1, 2]) {
          expect(findOptimalSmokes(segments, radius, k)).toEqual(
            findOptimalSmokesReference(segments, radius, k),
          );
          cases++;
        }
      }
    }
    expect(cases).toBe(48);
  });

  it('keeps the fast path exact against the reference loop for custom grids on a real slice', () => {
    const kills = filterKills(bundle.kills, {
      team: 'all',
      map: 'haven',
      side: 'defense',
      player: 'all',
      phase: 'all',
    });
    expect(kills).toHaveLength(1342);
    const prefix = kills.slice(0, 400).map((kill) => [
      { x: kill.op_x, y: kill.op_y },
      { x: kill.vic_x, y: kill.vic_y },
    ] as [{ x: number; y: number }, { x: number; y: number }]);
    for (const grid of [25, 50, 100]) {
      for (const radius of [410, 450, 475]) {
        for (const k of [1, 2]) {
          expect(
            findOptimalSmokes(prefix, radius, k, grid),
            `grid=${grid} r=${radius} k=${k}`,
          ).toEqual(findOptimalSmokesReference(prefix, radius, k, grid));
        }
      }
    }
  });
});
