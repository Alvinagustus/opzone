import { describe, expect, it } from 'vitest';
import {
  filterDeaths,
  filterKills,
  filterTeamsByCircuit,
  gcTeamIds,
  playerOptions,
} from '../src/data/filters';
import { summarizeCounterDeaths } from '../src/data/stats';
import { buildBriefMarkdown } from '../src/data/brief';
import { decodeUrlState, encodeUrlState } from '../src/data/url-state';
import { teamLabel } from '../src/state';
import type { Filters, MapMeta, MapsFile, OpBundle, Team } from '../src/types';
import { makeDeath, makeKill, makeMapMeta, makeSmoke, makeWall } from './fixtures/records';

const teams: Team[] = [
  { id: '79', name: 'Cloud9', is_gc: false },
  { id: '3429', name: 'Cloud9 GC', is_gc: true },
  { id: '99', name: 'Other GC', is_gc: true },
];

const mapMeta: MapMeta = makeMapMeta({ key: 'pearl', name: 'Pearl' });
const mapsFile: MapsFile = { source: 'test', maps: [mapMeta] };
const mapLookup = new Map<string, MapMeta>([[mapMeta.key, mapMeta]]);

function makeBundle(): OpBundle {
  return {
    meta: {
      generated_at: '2026-12-24T00:00:00Z',
      series_count: 2,
      games_count: 2,
      op_kills_count: 3,
      op_deaths_count: 2,
    },
    teams,
    kills: [
      makeKill({ team_id: '79', map: 'pearl', side: 'defense', player: 'OXY' }),
      makeKill({ team_id: '3429', map: 'pearl', side: 'defense', player: 'meL' }),
      makeKill({ team_id: '99', map: 'pearl', side: 'defense', player: 'Katsumi' }),
    ],
    deaths: [
      makeDeath({ team_id: '79', map: 'pearl', side: 'defense', player: 'OXY' }),
      makeDeath({ team_id: '3429', map: 'pearl', side: 'defense', player: 'meL' }),
    ],
  };
}

describe('VCT / Game Changers circuit filter', () => {
  it('partitions teams by circuit', () => {
    expect(filterTeamsByCircuit(teams, 'all')).toHaveLength(3);
    expect(filterTeamsByCircuit(teams, 'vct').map((t) => t.id)).toEqual(['79']);
    expect(filterTeamsByCircuit(teams, 'gc').map((t) => t.id)).toEqual(['3429', '99']);
  });

  it('filters kills, deaths, and player options by circuit when team is all', () => {
    const bundle = makeBundle();
    const gcIds = gcTeamIds(bundle.teams);
    const vctFilters: Filters = {
      circuit: 'vct',
      team: 'all',
      map: 'pearl',
      side: 'defense',
      player: 'all',
      phase: 'all',
    };
    const gcFilters: Filters = { ...vctFilters, circuit: 'gc' };

    expect(filterKills(bundle.kills, vctFilters, gcIds).map((k) => k.player)).toEqual(['OXY']);
    expect(filterDeaths(bundle.deaths, vctFilters, gcIds).map((d) => d.player)).toEqual(['OXY']);
    expect(playerOptions(bundle.kills, 'all', 'pearl', 'defense', 'vct', gcIds)).toEqual(['OXY']);

    expect(filterKills(bundle.kills, gcFilters, gcIds).map((k) => k.player)).toEqual([
      'meL',
      'Katsumi',
    ]);
    expect(filterDeaths(bundle.deaths, gcFilters, gcIds).map((d) => d.player)).toEqual(['meL']);
    expect(playerOptions(bundle.kills, 'all', 'pearl', 'defense', 'gc', gcIds)).toEqual([
      'Katsumi',
      'meL',
    ]);
  });

  it('formats aggregate team labels by circuit', () => {
    expect(teamLabel(teams, 'all', 'all')).toBe('All Pro Corpus');
    expect(teamLabel(teams, 'all', 'vct')).toBe('All VCT Teams');
    expect(teamLabel(teams, 'all', 'gc')).toBe('All Game Changers');
    expect(teamLabel(teams, '3429', 'gc')).toBe('Cloud9 GC');
  });
});

describe('counter-death aggregate summary', () => {
  it('ranks top pre-death utilities (counted once per death) and killer weapons', () => {
    const deaths = [
      makeDeath({
        killer_weapon: 'Vandal',
        pre_util: [
          { ability: 'Flashpoint', agent: 'breach', dt_s: 1.2 },
          { ability: 'Flashpoint', agent: 'breach', dt_s: 3.0 },
          { ability: 'Recon Bolt', agent: 'sova', dt_s: 2.1 },
        ],
      }),
      makeDeath({
        killer_weapon: 'Vandal',
        pre_util: [{ ability: 'Flashpoint', agent: 'breach', dt_s: 0.8 }],
      }),
      makeDeath({
        killer_weapon: 'Phantom',
        pre_util: [],
      }),
      makeDeath({
        killer_weapon: null,
        pre_util: [{ ability: 'Prowler', agent: 'fade', dt_s: 1.5 }],
      }),
    ];

    const summary = summarizeCounterDeaths(deaths, 3);
    expect(summary.totalDeaths).toBe(4);
    expect(summary.deathsWithPreUtil).toBe(3);
    expect(summary.topPreUtil).toEqual([
      { label: 'Flashpoint', count: 2 },
      { label: 'Prowler', count: 1 },
      { label: 'Recon Bolt', count: 1 },
    ]);
    expect(summary.topWeapons).toEqual([
      { label: 'Vandal', count: 2 },
      { label: 'Ability / other', count: 1 },
      { label: 'Phantom', count: 1 },
    ]);

    const md = buildBriefMarkdown({
      filters: { team: 'all', map: 'pearl', side: 'defense', player: 'all', phase: 'all' },
      teamLabel: 'All Pro Corpus',
      mapMeta,
      stats: {
        activeKills: 0,
        blockedKills: 0,
        deniedPercent: 0,
        blocked: [],
        perUtility: [],
        utilityCount: 0,
      },
      utilities: [],
      deaths,
    });
    expect(md).toContain('Top pre-death utility (temporal proximity, <= 5 s): Flashpoint (2/4)');
    expect(md).toContain('Top Op-killing weapons: Vandal (2/4)');
  });
});

describe('shareable URL state', () => {
  it('round-trips filters, callouts, smokes, and walls cleanly', () => {
    const bundle = makeBundle();
    const smoke = makeSmoke(1200, -800, 410, { id: 1, typeId: 'omen-dark-cover' });
    const wall = makeWall(100, 200, 1500, 1200, { id: 2, typeId: 'viper-toxic-screen' });
    const query = encodeUrlState({
      filters: {
        circuit: 'gc',
        team: '3429',
        map: 'pearl',
        side: 'defense',
        player: 'meL',
        phase: 'early',
      },
      utilities: [smoke, wall],
      showCallouts: true,
    });

    const decoded = decodeUrlState(`?${query}`, { bundle, maps: mapsFile, mapLookup });
    expect(decoded).not.toBeNull();
    expect(decoded?.filters).toEqual({
      circuit: 'gc',
      team: '3429',
      map: 'pearl',
      side: 'defense',
      player: 'meL',
      phase: 'early',
    });
    expect(decoded?.showCallouts).toBe(true);
    expect(decoded?.utilities).toHaveLength(2);
    expect(decoded?.utilities[0]).toMatchObject({
      kind: 'circle',
      typeId: 'omen-dark-cover',
      x: 1200,
      y: -800,
      radius: 410,
    });
    expect(decoded?.utilities[1]).toMatchObject({
      kind: 'wall',
      typeId: 'viper-toxic-screen',
      ax: 100,
      ay: 200,
      bx: 1500,
      by: 1200,
    });
  });

  it('returns null for empty search and ignores malformed parameters safely', () => {
    const bundle = makeBundle();
    expect(decodeUrlState('', { bundle, maps: mapsFile, mapLookup })).toBeNull();

    const decoded = decodeUrlState(
      '?circuit=gc&team=79&map=nonexistent&side=invalid&player=ghost&u=bad:1,2;omen-dark-cover:NaN,0',
      { bundle, maps: mapsFile, mapLookup },
    );
    expect(decoded).not.toBeNull();
    expect(decoded?.filters.circuit).toBe('gc');
    expect(decoded?.filters.team).toBe('all');
    expect(decoded?.filters.map).toBe('pearl');
    expect(decoded?.filters.player).toBe('all');
    expect(decoded?.utilities).toEqual([]);
  });
});
