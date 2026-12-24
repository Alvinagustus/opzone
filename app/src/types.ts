export type Side = 'attack' | 'defense';

export type CircuitFilter = 'all' | 'vct' | 'gc';

export type PhaseBucket = 'all' | 'early' | 'mid' | 'late';

export type TeamFilter = 'all' | string;

export type PlayerFilter = 'all' | string;

export interface Point {
  x: number;
  y: number;
}

export interface UvPoint {
  u: number;
  v: number;
}

export interface MapTransform {
  x_multiplier: number;
  y_multiplier: number;
  x_scalar_to_add: number;
  y_scalar_to_add: number;
}

export interface Team {
  id: string;
  name: string;
  is_gc: boolean;
}

export interface Callout {
  name: string;
  region: string;
  x: number;
  y: number;
  u: number;
  v: number;
}

export interface MapMeta extends MapTransform {
  uuid: string;
  name: string;
  key: string;
  map_url: string;
  minimap_url: string;
  callouts: Callout[];
}

export interface MapsFile {
  source: string;
  fetched_at?: string;
  maps: MapMeta[];
}

export interface PreUtilCast {
  ability: string;
  agent: string;
  dt_s: number;
}

export interface KillRecord {
  series_id: string;
  round_id: string;
  clock_s: number;
  map: string;
  side: Side;
  team_id: string;
  player: string;
  agent: string;
  op_x: number;
  op_y: number;
  vic_x: number;
  vic_y: number;
}

export interface DeathRecord {
  series_id: string;
  round_id: string;
  clock_s: number;
  map: string;
  side: Side;
  team_id: string;
  player: string;
  agent: string;
  x: number;
  y: number;
  killer_weapon: string | null;
  pre_util: PreUtilCast[];
}

export interface BundleMeta {
  generated_at: string;
  series_count: number;
  games_count: number;
  op_kills_count: number;
  op_deaths_count: number;
}

export interface RawBundle {
  meta: BundleMeta;
  teams: Team[];
  field_order: {
    kills: string[];
    deaths: string[];
  };
  kills: unknown[][];
  deaths: unknown[][];
}

export interface OpBundle {
  meta: BundleMeta;
  teams: Team[];
  kills: KillRecord[];
  deaths: DeathRecord[];
}

interface UtilityTypeBase {
  id: string;
  label: string;
  agent: string;
  ability: string;
  color: string;
}

export interface CircleUtilityType extends UtilityTypeBase {
  kind: 'circle';
  radius: number;
}

export interface WallUtilityType extends UtilityTypeBase {
  kind: 'wall';
  radius: null;
}

export type UtilityType = CircleUtilityType | WallUtilityType;

export interface CircleUtility {
  id: number;
  typeId: string;
  kind: 'circle';
  x: number;
  y: number;
  radius: number;
}

export interface WallUtility {
  id: number;
  typeId: string;
  kind: 'wall';
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export type PlacedUtility = CircleUtility | WallUtility;

export type UtilityHandle = 'center' | 'a' | 'b';

export interface Filters {
  circuit?: CircuitFilter;
  team: TeamFilter;
  map: string;
  side: Side;
  player: PlayerFilter;
  phase: PhaseBucket;
}

export interface KillCluster {
  key: string;
  player: string;
  teamId: string;
  side: Side;
  x: number;
  y: number;
  count: number;
}

export interface CounterSlice {
  circuit?: CircuitFilter;
  teamId: string | null;
  map: string;
  side: Side;
  player: string | null;
  phase: PhaseBucket;
}

export interface CounterTarget {
  source: 'death' | 'cluster';
  player: string;
  teamId: string;
  x: number;
  y: number;
}
