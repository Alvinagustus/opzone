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
import { chooseDefaultLanding, orderTeams, PINNED_TEAM_IDS } from '../src/data/bundle';
import { computeBlockStats } from '../src/data/stats';
import { UTILITY_TYPE_MAP, createPlacedUtility } from '../src/data/utilities';
import { buildDrawerState, openDrawerState, deriveSlice } from '../src/state';
import type { Filters, MapMeta, OpBundle, Team } from '../src/types';
import { makeDeath, makeKill, makeMapMeta, makeSmoke, makeTestMap, makeWall } from './fixtures/records';

const mapMeta: MapMeta = makeMapMeta();

function makeBundle(overrides: Partial<OpBundle> = {}): OpBundle {
  return {
    meta: {
      generated_at: '2026-12-23T15:02:20Z',
      series_count: 1,
      games_count: 1,
      op_kills_count: 0,
      op_deaths_count: 0,
    },
    teams: [
      { id: '79', name: 'Cloud9', is_gc: false },
      { id: '3429', name: 'Cloud9 GC', is_gc: true },
    ],
    kills: [],
    deaths: [],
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
      makeKill({ clock_s: 5 }),
      makeKill({ clock_s: 20 }),
      makeKill({ clock_s: 45 }),
    ];
    const deaths = [
      makeDeath({ clock_s: 5 }),
      makeDeath({ clock_s: 20 }),
      makeDeath({ clock_s: 45 }),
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
      makeKill(),
      makeKill({ team_id: '3429' }),
      makeKill({ side: 'attack' }),
      makeKill({ map: 'haven' }),
      makeKill({ player: 'Bravo' }),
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
      makeKill({ player: 'Bravo', team_id: '3429', map: 'pearl' }),
      makeKill({ player: 'Alpha', team_id: '79', map: 'pearl' }),
      makeKill({ player: 'Charlie', team_id: '79', map: 'pearl', side: 'attack' }),
      makeKill({ player: 'Delta', team_id: '79', map: 'haven' }),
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

describe('default landing selection', () => {
  const teams: Team[] = [
    { id: '79', name: 'Cloud9', is_gc: false },
    { id: '3429', name: 'Cloud9 GC', is_gc: true },
    { id: '1', name: 'Alpha Esports', is_gc: false },
  ];
  const maps = [{ key: 'split' }, { key: 'haven' }, { key: 'pearl' }];

  function kills(
    count: number,
    overrides: Partial<Parameters<typeof makeKill>[0]> = {},
  ): ReturnType<typeof makeKill>[] {
    return Array.from({ length: count }, () => makeKill(overrides));
  }

  it('prefers the highest Defense slice in the 10 to 60 range for Cloud9', () => {
    const data = [
      ...kills(17, { team_id: '79', map: 'pearl', side: 'defense' }),
      ...kills(60, { team_id: '79', map: 'haven', side: 'attack' }),
      ...kills(9, { team_id: '79', map: 'split', side: 'defense' }),
      ...kills(75, { team_id: '79', map: 'split', side: 'attack' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: '79',
      map: 'pearl',
      side: 'defense',
      count: 17,
    });
  });

  it('accepts both range boundaries 10 and 60', () => {
    const data = [
      ...kills(10, { team_id: '79', map: 'split', side: 'defense' }),
      ...kills(60, { team_id: '79', map: 'pearl', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: '79',
      map: 'pearl',
      side: 'defense',
      count: 60,
    });
  });

  it('falls to Attack in range when no Defense slice is in range', () => {
    const data = [
      ...kills(5, { team_id: '79', map: 'split', side: 'defense' }),
      ...kills(20, { team_id: '79', map: 'haven', side: 'attack' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: '79',
      map: 'haven',
      side: 'attack',
      count: 20,
    });
  });

  it('Defense wins ties across sides and ties break by maps.json order', () => {
    const crossSideTie = [
      ...kills(20, { team_id: '79', map: 'split', side: 'attack' }),
      ...kills(20, { team_id: '79', map: 'haven', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(teams, maps, crossSideTie)).toEqual({
      team: '79',
      map: 'haven',
      side: 'defense',
      count: 20,
    });
    const mapTie = [
      ...kills(20, { team_id: '79', map: 'haven', side: 'defense' }),
      ...kills(20, { team_id: '79', map: 'split', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(teams, maps, mapTie)).toEqual({
      team: '79',
      map: 'split',
      side: 'defense',
      count: 20,
    });
  });

  it('falls back to the densest slice for Cloud9 when nothing is in range', () => {
    const data = [
      ...kills(80, { team_id: '79', map: 'split', side: 'defense' }),
      ...kills(70, { team_id: '79', map: 'haven', side: 'attack' }),
      ...kills(5, { team_id: '79', map: 'pearl', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: '79',
      map: 'split',
      side: 'defense',
      count: 80,
    });
  });

  it('prefers Defense when densest slices tie across sides outside the range', () => {
    const data = [
      ...kills(80, { team_id: '79', map: 'split', side: 'attack' }),
      ...kills(80, { team_id: '79', map: 'haven', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: '79',
      map: 'haven',
      side: 'defense',
      count: 80,
    });
  });

  it('falls back to Cloud9 GC when Cloud9 is missing', () => {
    const withoutCloud9 = teams.filter((team) => team.id !== '79');
    const data = [
      ...kills(13, { team_id: '3429', map: 'pearl', side: 'defense' }),
      ...kills(300, { team_id: '1', map: 'split', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(withoutCloud9, maps, data)).toEqual({
      team: '3429',
      map: 'pearl',
      side: 'defense',
      count: 13,
    });
  });

  it('falls back to Cloud9 GC when Cloud9 has no kills', () => {
    const data = [
      ...kills(13, { team_id: '3429', map: 'pearl', side: 'defense' }),
      ...kills(300, { team_id: '1', map: 'split', side: 'defense' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: '3429',
      map: 'pearl',
      side: 'defense',
      count: 13,
    });
  });

  it('falls back to All Pro Corpus with the densest slice when neither Cloud9 team has kills', () => {
    const data = [
      ...kills(300, { team_id: '1', map: 'pearl', side: 'defense' }),
      ...kills(120, { team_id: '1', map: 'split', side: 'attack' }),
    ];
    expect(chooseDefaultLanding(teams, maps, data)).toEqual({
      team: 'all',
      map: 'pearl',
      side: 'defense',
      count: 300,
    });
  });

  it('returns the first map and defense when there are no kills at all', () => {
    expect(chooseDefaultLanding(teams, maps, [])).toEqual({
      team: 'all',
      map: 'split',
      side: 'defense',
      count: 0,
    });
  });
});

describe('Anti-Op Brief markdown', () => {
  it('has the expected filename', () => {
    expect(BRIEF_FILENAME).toBe('opzone-anti-op-brief.md');
  });

  it('includes filters, stats, utilities, callouts and counter rounds', () => {
    const kills = [
      makeKill(),
      makeKill({ op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 }),
    ];
    const utility = makeSmoke(100, 100, 410);
    const stats = computeBlockStats(kills, [utility]);
    const deaths = [
      makeDeath({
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
    const wall = makeWall(100, 0, 200, 0, { id: 2 });
    expect(UTILITY_TYPE_MAP['viper-toxic-screen'].kind).toBe('wall');
    const markdown = buildBriefMarkdown({
      filters: { team: 'all', map: 'split', side: 'attack', player: 'all', phase: 'all' },
      teamLabel: 'All Pro Corpus',
      mapMeta,
      stats: computeBlockStats([makeKill()], [wall]),
      utilities: [wall],
      deaths: [],
    });
    expect(markdown).toContain('Viper Toxic Screen (wall segment)');
    expect(markdown).toContain('length 100 units (1.00 m)');
    expect(markdown).toContain('endpoint A (100, 0)');
    expect(markdown).toContain('endpoint B (200, 0)');
    expect(markdown).toContain('no Operator deaths recorded for this slice');
  });
});

describe('buildDrawerState slice consistency', () => {
  const mapLookup = new Map<string, MapMeta>([['split', mapMeta]]);
  const bundle = makeBundle({
    kills: [
      makeKill({ team_id: '79', player: 'Alpha', op_x: 0, op_y: 0, vic_x: 1000, vic_y: 0 }),
      makeKill({ team_id: '79', player: 'Alpha', op_x: 0, op_y: 5000, vic_x: 1000, vic_y: 5000 }),
      makeKill({ team_id: '3429', player: 'Bravo', op_x: 0, op_y: 0, vic_x: 1000, vic_y: 0 }),
    ],
    deaths: [
      makeDeath({ team_id: '79', player: 'Alpha' }),
      makeDeath({ team_id: '3429', player: 'Bravo', series_id: '9' }),
    ],
  });
  const currentFilters: Filters = {
    team: 'all',
    map: 'split',
    side: 'defense',
    player: 'all',
    phase: 'all',
  };

  it('derives coverage from the target slice, not the current UI filters', () => {
    const smoke = makeSmoke(500, 0, 410);
    const slice = {
      teamId: '79',
      map: 'split',
      side: 'defense' as const,
      player: 'Alpha',
      phase: 'all' as const,
    };
    const drawerState = buildDrawerState(
      { filters: currentFilters, utilities: [smoke], mapLookup, bundle },
      slice,
      'Kill cluster: Alpha (Cloud9) at (0, 0)',
    );

    // Current UI filters: all teams, all players = 3 kills.
    expect(deriveSlice(bundle, currentFilters, [smoke]).stats.activeKills).toBe(3);
    expect(drawerState.stats.activeKills).toBe(2);
    expect(drawerState.stats.blockedKills).toBe(1);
    expect(drawerState.stats.deniedPercent).toBeCloseTo(50, 10);
    expect(drawerState.stats.blocked).toEqual([true, false]);
    expect(drawerState.deaths).toHaveLength(1);
    expect(drawerState.teamLabel).toBe('Cloud9');
    expect(drawerState.filters).toEqual({
      team: '79',
      map: 'split',
      side: 'defense',
      player: 'Alpha',
      phase: 'all',
    });
  });

  it('writes filter summary, coverage and counter rounds all for the same slice', () => {
    const smoke = makeSmoke(500, 0, 410);
    const opened = openDrawerState(
      { filters: currentFilters, utilities: [smoke], mapLookup, bundle },
      {
        source: 'cluster',
        player: 'Bravo',
        teamId: '3429',
        x: 0,
        y: 0,
      },
    );
    expect(opened.drawerState.filters).toEqual({
      team: '3429',
      map: 'split',
      side: 'defense',
      player: 'Bravo',
      phase: 'all',
    });
    expect(opened.drawerState.stats.activeKills).toBe(1);
    expect(opened.drawerState.stats.blockedKills).toBe(1);
    expect(opened.drawerState.stats.deniedPercent).toBeCloseTo(100, 10);
    expect(opened.drawerState.deaths).toHaveLength(1);
    expect(opened.drawerState.deaths[0].series_id).toBe('9');
    const markdown = buildBriefMarkdown(opened.drawerState);
    expect(markdown).toContain(
      'Filter summary: Cloud9 GC | Split | Defense | Bravo | All phases',
    );
    expect(markdown).toContain('- Active sightlines: 1');
    expect(markdown).toContain('- Blocked sightlines: 1');
    expect(markdown).toContain('- % Sightlines Denied: 100.0%');
    expect(markdown).toContain('series 9 | round-4');
    expect(markdown).not.toContain('series 2 | round-4');
  });

  it('uses the slice team label when no target is given', () => {
    const opened = openDrawerState(
      { filters: currentFilters, utilities: [], mapLookup, bundle },
      null,
    );
    expect(opened.store.subjectLabel).toBe('Current filter slice');
    expect(opened.drawerState.filters).toEqual(currentFilters);
    expect(opened.drawerState.stats.activeKills).toBe(3);
    expect(opened.drawerState.deaths).toHaveLength(2);
  });

  it('throws a clear error for an unknown map key', () => {
    expect(() =>
      buildDrawerState(
        { filters: currentFilters, utilities: [], mapLookup, bundle },
        {
          teamId: null,
          map: 'nope',
          side: 'defense',
          player: null,
          phase: 'all',
        },
        'Current filter slice',
      ),
    ).toThrow('Unknown map key: nope');
  });
});

describe('wall default span', () => {
  it('keeps the default wall span inside the map and never longer than 2 * half length', () => {
    const map = makeTestMap();
    const type = UTILITY_TYPE_MAP['viper-toxic-screen'];
    const placed = createPlacedUtility(type, 0, 0, 1, map);
    expect(placed.kind).toBe('wall');
    if (placed.kind !== 'wall') {
      return;
    }
    expect(placed.by - placed.ay).toBeLessThanOrEqual(2000);
    expect(placed.ay).toBeGreaterThanOrEqual(-5000);
    expect(placed.by).toBeLessThanOrEqual(5000);
  });

  it('clamps a tiny map span to the map bounds', () => {
    const tiny = makeMapMeta({
      key: 'tiny',
      x_multiplier: 0.001,
      y_multiplier: -0.001,
      x_scalar_to_add: 0.5,
      y_scalar_to_add: 0.5,
    });
    const placed = createPlacedUtility(UTILITY_TYPE_MAP['viper-toxic-screen'], 0, 0, 1, tiny);
    expect(placed.kind).toBe('wall');
    if (placed.kind !== 'wall') {
      return;
    }
    expect(placed.ay).toBeCloseTo(-500, 6);
    expect(placed.by).toBeCloseTo(500, 6);
  });
});
