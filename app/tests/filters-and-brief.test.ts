import { describe, expect, it } from 'vitest';
import {
  filterDeaths,
  filterKills,
  matchesPhase,
  phaseOf,
  playerOptions,
  PHASE_LABELS,
} from '../src/data/filters';
import { buildBriefMarkdown, BRIEF_FILENAME } from '../src/data/brief';
import { orderTeams, PINNED_TEAM_IDS } from '../src/data/bundle';
import { computeBlockStats } from '../src/data/stats';
import { UTILITY_TYPE_MAP } from '../src/data/utilities';
import type { DeathRecord, Filters, KillRecord, MapMeta, Team } from '../src/types';

function kill(overrides: Partial<KillRecord>): KillRecord {
  return {
    series_id: '1',
    round_id: 'round-1',
    clock_s: 10,
    map: 'split',
    side: 'defense',
    team_id: '79',
    player: 'Alpha',
    agent: 'jett',
    op_x: 0,
    op_y: 0,
    vic_x: 1000,
    vic_y: 0,
    ...overrides,
  };
}

function death(overrides: Partial<DeathRecord>): DeathRecord {
  return {
    series_id: '2',
    round_id: 'round-4',
    clock_s: 30,
    map: 'split',
    side: 'defense',
    team_id: '79',
    player: 'Alpha',
    agent: 'jett',
    x: 100,
    y: 100,
    killer_weapon: 'vandal',
    pre_util: [],
    ...overrides,
  };
}

describe('round phase boundaries', () => {
  it('buckets clock_s at 20 and 45 boundaries', () => {
    expect(phaseOf(0)).toBe('early');
    expect(phaseOf(19.9)).toBe('early');
    expect(phaseOf(19.99)).toBe('early');
    expect(phaseOf(20)).toBe('mid');
    expect(phaseOf(44.9)).toBe('mid');
    expect(phaseOf(45)).toBe('late');
    expect(phaseOf(100)).toBe('late');
  });

  it('matches the declared boundaries', () => {
    expect(matchesPhase(19.999, 'early')).toBe(true);
    expect(matchesPhase(20, 'early')).toBe(false);
    expect(matchesPhase(20, 'mid')).toBe(true);
    expect(matchesPhase(45, 'mid')).toBe(false);
    expect(matchesPhase(45, 'late')).toBe(true);
    expect(matchesPhase(45, 'all')).toBe(true);
    expect(PHASE_LABELS.early).toBe('0 to 20 s');
    expect(PHASE_LABELS.mid).toBe('20 to 45 s');
    expect(PHASE_LABELS.late).toBe('45 s+');
  });

  it('applies the same phase filter to kills and deaths', () => {
    const kills = [
      kill({ clock_s: 5 }),
      kill({ clock_s: 20 }),
      kill({ clock_s: 45 }),
    ];
    const deaths = [
      death({ clock_s: 5 }),
      death({ clock_s: 20 }),
      death({ clock_s: 45 }),
    ];
    const filters: Filters = {
      team: 'all',
      map: 'split',
      side: 'defense',
      player: 'all',
      phase: 'mid',
    };
    expect(filterKills(kills, filters).map((item) => item.clock_s)).toEqual([20]);
    expect(filterDeaths(deaths, filters).map((item) => item.clock_s)).toEqual([20]);
  });

  it('filters by team, map, side and player', () => {
    const kills = [
      kill({}),
      kill({ team_id: '3429' }),
      kill({ side: 'attack' }),
      kill({ map: 'haven' }),
      kill({ player: 'Bravo' }),
    ];
    const filters: Filters = {
      team: '79',
      map: 'split',
      side: 'defense',
      player: 'Alpha',
      phase: 'all',
    };
    expect(filterKills(kills, filters)).toHaveLength(1);
  });
});

describe('player options', () => {
  it('come from the current team, map and side kill slice', () => {
    const kills = [
      kill({ player: 'Bravo', team_id: '3429', map: 'pearl' }),
      kill({ player: 'Alpha', team_id: '79', map: 'pearl' }),
      kill({ player: 'Charlie', team_id: '79', map: 'pearl', side: 'attack' }),
      kill({ player: 'Delta', team_id: '79', map: 'haven' }),
    ];
    expect(playerOptions(kills, '79', 'pearl', 'defense')).toEqual(['Alpha']);
    expect(playerOptions(kills, '3429', 'pearl', 'defense')).toEqual(['Bravo']);
    expect(playerOptions(kills, 'all', 'pearl', 'attack')).toEqual(['Charlie']);
    expect(playerOptions(kills, 'all', 'bind', 'defense')).toEqual([]);
  });
});

describe('team ordering', () => {
  it('pins Cloud9 and Cloud9 GC at the top', () => {
    const teams: Team[] = [
      { id: '1', name: 'Alpha Esports', is_gc: false },
      { id: '3429', name: 'Cloud9 GC', is_gc: true },
      { id: '2', name: 'Beta', is_gc: false },
      { id: '79', name: 'Cloud9', is_gc: false },
    ];
    const ordered = orderTeams(teams);
    expect(ordered.slice(0, 2).map((team) => team.name)).toEqual(['Cloud9', 'Cloud9 GC']);
    expect(ordered.map((team) => team.id).slice(0, 2)).toEqual([...PINNED_TEAM_IDS]);
    expect(ordered.slice(2).map((team) => team.name)).toEqual(['Alpha Esports', 'Beta']);
  });
});

describe('Anti-Op Brief markdown', () => {
  const mapMeta = {
    uuid: 'u1',
    name: 'Split',
    key: 'split',
    map_url: '',
    minimap_url: '',
    x_multiplier: 7.8e-05,
    y_multiplier: -7.8e-05,
    x_scalar_to_add: 0.842188,
    y_scalar_to_add: 0.697578,
    callouts: [{ name: 'Mid', region: 'A', x: 0, y: 0, u: 0.84, v: 0.69 }],
  } as unknown as MapMeta;

  it('has the expected filename', () => {
    expect(BRIEF_FILENAME).toBe('opzone-anti-op-brief.md');
  });

  it('includes filters, stats, utilities, callouts and counter rounds', () => {
    const kills = [
      kill({}),
      kill({ op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 }),
    ];
    const utility = {
      id: 1,
      typeId: 'omen-dark-cover',
      kind: 'circle' as const,
      x: 100,
      y: 100,
      radius: 410,
      ax: 100,
      ay: 100,
      bx: 100,
      by: 100,
    };
    const stats = computeBlockStats(kills, [utility]);
    const deaths = [
      death({
        pre_util: [{ ability: 'dark-cover', agent: 'omen', dt_s: 1.2 }],
        killer_weapon: null,
      }),
    ];
    const markdown = buildBriefMarkdown({
      filters: { team: '79', map: 'split', side: 'defense', player: 'all', phase: 'mid' },
      teamLabel: 'Cloud9',
      mapMeta,
      stats,
      utilities: [utility],
      deaths,
      player: null,
    });
    expect(markdown).toContain('# OpZone Anti-Op Brief');
    expect(markdown).toContain('Team: Cloud9');
    expect(markdown).toContain('Map: Split (split)');
    expect(markdown).toContain('Side: Defense');
    expect(markdown).toContain('Round phase: 20 to 45 s (20 <= clock_s < 45)');
    expect(markdown).toContain('- Active sightlines: 2');
    expect(markdown).toContain('- Blocked sightlines: 1');
    expect(markdown).toContain('- % Sightlines Denied: 50.0%');
    expect(markdown).toContain('Omen Dark Cover (circular smoke)');
    expect(markdown).toContain('radius 410 units (4.10 m)');
    expect(markdown).toContain('center (100, 100)');
    expect(markdown).toContain('nearest callout: Mid (A)');
    expect(markdown).toContain('temporal proximity only');
    expect(markdown).toContain('series 2 | round-4 | clock 30.0 s');
    expect(markdown).toContain('killer_weapon none (ability or no weapon delta)');
    expect(markdown).toContain('dark-cover (omen, 1.2 s before)');
    expect(markdown).not.toContain('NaN');
    expect(markdown).not.toContain('Infinity');
  });

  it('lists a wall with endpoints and length', () => {
    const wall = {
      id: 2,
      typeId: 'viper-toxic-screen',
      kind: 'wall' as const,
      x: 150,
      y: 0,
      radius: 0,
      ax: 100,
      ay: 0,
      bx: 200,
      by: 0,
    };
    expect(UTILITY_TYPE_MAP['viper-toxic-screen'].kind).toBe('wall');
    const markdown = buildBriefMarkdown({
      filters: { team: 'all', map: 'split', side: 'attack', player: 'all', phase: 'all' },
      teamLabel: 'All Pro Corpus',
      mapMeta,
      stats: computeBlockStats([kill({})], [wall]),
      utilities: [wall],
      deaths: [],
      player: null,
    });
    expect(markdown).toContain('Viper Toxic Screen (wall segment)');
    expect(markdown).toContain('length 100 units (1.00 m)');
    expect(markdown).toContain('endpoint A (100, 0)');
    expect(markdown).toContain('endpoint B (200, 0)');
    expect(markdown).toContain('no Operator deaths recorded for this slice');
  });
});
