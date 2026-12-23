import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  chooseDefaultMapSide,
  decodeBundleWithReport,
  KILL_FIELDS,
  DEATH_FIELDS,
  orderTeams,
} from '../src/data/bundle';
import { filterDeaths, filterKills } from '../src/data/filters';
import { computeBlockStats } from '../src/data/stats';
import { optimizeSmokes } from '../src/data/solver';
import type { KillRecord, MapMeta, MapsFile, OpBundle, PlacedUtility, RawBundle } from '../src/types';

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

function smoke(x: number, y: number, radius: number): PlacedUtility {
  return {
    id: 1,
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
      for (const [x, y] of [
        [kill.op_x, kill.op_y],
        [kill.vic_x, kill.vic_y],
      ]) {
        const u = y * map.x_multiplier + map.x_scalar_to_add;
        const v = x * map.y_multiplier + map.y_scalar_to_add;
        expect(u).toBeGreaterThanOrEqual(0);
        expect(u).toBeLessThanOrEqual(1);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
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

  it('picks the densest real map and side as default', () => {
    const defaults = chooseDefaultMapSide(mapsFile.maps, bundle.kills);
    expect(maps.has(defaults.map)).toBe(true);
    expect(['attack', 'defense']).toContain(defaults.side);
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
    const wall = (ax: number, ay: number, bx: number, by: number): PlacedUtility => ({
      id: 2,
      typeId: 'viper-toxic-screen',
      kind: 'wall',
      x: (ax + bx) / 2,
      y: (ay + by) / 2,
      radius: 0,
      ax,
      ay,
      bx,
      by,
    });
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
