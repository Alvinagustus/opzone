import type {
  CircleUtility,
  DeathRecord,
  KillCluster,
  KillRecord,
  MapMeta,
  WallUtility,
} from '../../src/types';

export const SPLIT_TRANSFORM = {
  x_multiplier: 7.8e-05,
  y_multiplier: -7.8e-05,
  x_scalar_to_add: 0.842188,
  y_scalar_to_add: 0.697578,
};

export function makeMapMeta(overrides: Partial<MapMeta> = {}): MapMeta {
  return {
    uuid: 'u1',
    name: 'Split',
    key: 'split',
    map_url: '',
    minimap_url: '',
    ...SPLIT_TRANSFORM,
    callouts: [{ name: 'Mid', region: 'A', x: 0, y: 0, u: 0.84, v: 0.69 }],
    ...overrides,
  };
}

export function makeTestMap(): MapMeta {
  return {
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
  };
}

export function makeKill(overrides: Partial<KillRecord> = {}): KillRecord {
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

export function makeDeath(overrides: Partial<DeathRecord> = {}): DeathRecord {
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

export function makeSmoke(
  x: number,
  y: number,
  radius: number,
  overrides: Partial<CircleUtility> = {},
): CircleUtility {
  return {
    id: 1,
    typeId: 'omen-dark-cover',
    kind: 'circle',
    x,
    y,
    radius,
    ...overrides,
  };
}

export function makeWall(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  overrides: Partial<WallUtility> = {},
): WallUtility {
  return {
    id: 1,
    typeId: 'viper-toxic-screen',
    kind: 'wall',
    ax,
    ay,
    bx,
    by,
    ...overrides,
  };
}

export function makeCluster(overrides: Partial<KillCluster> = {}): KillCluster {
  return {
    key: 'Alpha|defense|0|0',
    player: 'Alpha',
    teamId: '79',
    side: 'defense',
    x: 200,
    y: 150,
    count: 2,
    ...overrides,
  };
}
