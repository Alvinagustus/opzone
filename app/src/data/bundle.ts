import type {
  BundleMeta,
  DeathRecord,
  KillRecord,
  MapsFile,
  OpBundle,
  PreUtilCast,
  RawBundle,
  Side,
  Team,
} from '../types';
import { CLOUD9_GC_TEAM_ID, CLOUD9_TEAM_ID, PRE_UTIL_WINDOW_SECONDS } from '../constants';

export const KILL_FIELDS = [
  'series_id',
  'round_id',
  'clock_s',
  'map',
  'side',
  'team_id',
  'player',
  'agent',
  'op_x',
  'op_y',
  'vic_x',
  'vic_y',
] as const;

export const DEATH_FIELDS = [
  'series_id',
  'round_id',
  'clock_s',
  'map',
  'side',
  'team_id',
  'player',
  'agent',
  'x',
  'y',
  'killer_weapon',
  'pre_util',
] as const;

export const PINNED_TEAM_IDS: readonly string[] = [CLOUD9_TEAM_ID, CLOUD9_GC_TEAM_ID];

export interface DecodeReport {
  bundle: OpBundle;
  skippedKills: number;
  skippedDeaths: number;
}

type IndexMap = Record<string, number>;

function indexFor(fieldOrder: unknown, kind: 'kills' | 'deaths', required: readonly string[]): IndexMap {
  if (!Array.isArray(fieldOrder)) {
    throw new Error(`Bundle field_order.${kind} must be an array of field names.`);
  }
  const index: IndexMap = {};
  fieldOrder.forEach((name, position) => {
    if (typeof name === 'string') {
      index[name] = position;
    }
  });
  const missing = required.filter((name) => !(name in index));
  if (missing.length > 0) {
    throw new Error(`Bundle field_order.${kind} is missing required fields: ${missing.join(', ')}`);
  }
  return index;
}

function textAt(row: unknown[], index: IndexMap, field: string): string | null {
  const value = row[index[field]];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function numberAt(row: unknown[], index: IndexMap, field: string): number | null {
  const value = row[index[field]];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sideAt(row: unknown[], index: IndexMap): Side | null {
  const value = row[index.side];
  return value === 'attack' || value === 'defense' ? value : null;
}

function decodePreUtil(value: unknown): PreUtilCast[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const casts: PreUtilCast[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const ability = record.ability;
    const agent = record.agent;
    const dt = record.dt_s;
    if (typeof ability !== 'string' || ability.length === 0) {
      continue;
    }
    if (typeof agent !== 'string' || agent.length === 0) {
      continue;
    }
    if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0 || dt > PRE_UTIL_WINDOW_SECONDS) {
      continue;
    }
    casts.push({ ability, agent, dt_s: dt });
  }
  casts.sort((a, b) => a.dt_s - b.dt_s);
  return casts.slice(0, 3);
}

export function decodeKillRow(row: unknown, index: IndexMap): KillRecord | null {
  if (!Array.isArray(row)) {
    return null;
  }
  const series_id = textAt(row, index, 'series_id');
  const round_id = textAt(row, index, 'round_id');
  const clock_s = numberAt(row, index, 'clock_s');
  const map = textAt(row, index, 'map');
  const side = sideAt(row, index);
  const team_id = textAt(row, index, 'team_id');
  const player = textAt(row, index, 'player');
  const agent = textAt(row, index, 'agent');
  const op_x = numberAt(row, index, 'op_x');
  const op_y = numberAt(row, index, 'op_y');
  const vic_x = numberAt(row, index, 'vic_x');
  const vic_y = numberAt(row, index, 'vic_y');
  if (
    series_id === null ||
    round_id === null ||
    clock_s === null ||
    clock_s < 0 ||
    map === null ||
    side === null ||
    team_id === null ||
    player === null ||
    agent === null ||
    op_x === null ||
    op_y === null ||
    vic_x === null ||
    vic_y === null
  ) {
    return null;
  }
  return {
    series_id,
    round_id,
    clock_s,
    map,
    side,
    team_id,
    player,
    agent,
    op_x,
    op_y,
    vic_x,
    vic_y,
  };
}

export function decodeDeathRow(row: unknown, index: IndexMap): DeathRecord | null {
  if (!Array.isArray(row)) {
    return null;
  }
  const series_id = textAt(row, index, 'series_id');
  const round_id = textAt(row, index, 'round_id');
  const clock_s = numberAt(row, index, 'clock_s');
  const map = textAt(row, index, 'map');
  const side = sideAt(row, index);
  const team_id = textAt(row, index, 'team_id');
  const player = textAt(row, index, 'player');
  const agent = textAt(row, index, 'agent');
  const x = numberAt(row, index, 'x');
  const y = numberAt(row, index, 'y');
  const rawWeapon = row[index.killer_weapon];
  const killer_weapon = typeof rawWeapon === 'string' && rawWeapon.length > 0 ? rawWeapon : null;
  if (
    series_id === null ||
    round_id === null ||
    clock_s === null ||
    clock_s < 0 ||
    map === null ||
    side === null ||
    team_id === null ||
    player === null ||
    agent === null ||
    x === null ||
    y === null
  ) {
    return null;
  }
  return {
    series_id,
    round_id,
    clock_s,
    map,
    side,
    team_id,
    player,
    agent,
    x,
    y,
    killer_weapon,
    pre_util: decodePreUtil(row[index.pre_util]),
  };
}

/**
 * Decode the compact row bundle using field_order, so a reordered field list
 * still decodes correctly. Malformed rows are skipped and counted.
 */
export function decodeBundleWithReport(raw: RawBundle): DecodeReport {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Bundle payload is not an object.');
  }
  if (!raw.meta || typeof raw.meta !== 'object') {
    throw new Error('Bundle meta is missing.');
  }
  if (!Array.isArray(raw.teams)) {
    throw new Error('Bundle teams must be an array.');
  }
  if (!raw.field_order || typeof raw.field_order !== 'object') {
    throw new Error('Bundle field_order is missing.');
  }
  if (!Array.isArray(raw.kills) || !Array.isArray(raw.deaths)) {
    throw new Error('Bundle kills and deaths must be arrays.');
  }
  const killIndex = indexFor(raw.field_order.kills, 'kills', KILL_FIELDS);
  const deathIndex = indexFor(raw.field_order.deaths, 'deaths', DEATH_FIELDS);
  const kills: KillRecord[] = [];
  let skippedKills = 0;
  for (const row of raw.kills) {
    const record = decodeKillRow(row, killIndex);
    if (record) {
      kills.push(record);
    } else {
      skippedKills += 1;
    }
  }
  const deaths: DeathRecord[] = [];
  let skippedDeaths = 0;
  for (const row of raw.deaths) {
    const record = decodeDeathRow(row, deathIndex);
    if (record) {
      deaths.push(record);
    } else {
      skippedDeaths += 1;
    }
  }
  const meta: BundleMeta = {
    generated_at: String(raw.meta.generated_at ?? ''),
    series_count: Number(raw.meta.series_count ?? 0),
    games_count: Number(raw.meta.games_count ?? 0),
    op_kills_count: Number(raw.meta.op_kills_count ?? 0),
    op_deaths_count: Number(raw.meta.op_deaths_count ?? 0),
  };
  const teams: Team[] = raw.teams
    .filter(
      (team): team is Team =>
        typeof team === 'object' &&
        team !== null &&
        typeof team.id === 'string' &&
        team.id.length > 0 &&
        typeof team.name === 'string' &&
        team.name.length > 0 &&
        typeof team.is_gc === 'boolean',
    )
    .map((team) => ({ id: team.id, name: team.name, is_gc: team.is_gc }));
  return { bundle: { meta, teams, kills, deaths }, skippedKills, skippedDeaths };
}

function compareTeamNames(a: Team, b: Team): number {
  const byName = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (byName !== 0) {
    return byName;
  }
  return a.id.localeCompare(b.id, 'en', { numeric: true });
}

/**
 * Pinned teams (Cloud9, then Cloud9 GC) lead the list, followed by every
 * other team sorted by name with a numeric id tiebreak.
 */
export function orderTeams(teams: readonly Team[]): Team[] {
  const pinned: Team[] = [];
  for (const id of PINNED_TEAM_IDS) {
    const match = teams.find((team) => team.id === id);
    if (match) {
      pinned.push(match);
    }
  }
  const rest = teams.filter((team) => !PINNED_TEAM_IDS.includes(team.id)).sort(compareTeamNames);
  return [...pinned, ...rest];
}

export interface DefaultMapSide {
  map: string;
  side: Side;
}

/**
 * Pick the map and side with the most Operator kills so the first view is the
 * densest real slice. Ties break to the order given by the caller.
 */
export function chooseDefaultMapSide(
  maps: readonly { key: string }[],
  kills: readonly KillRecord[],
): DefaultMapSide {
  const countsByMap = new Map<string, number>();
  const countsBySide = new Map<string, { defense: number; attack: number }>();
  for (const kill of kills) {
    countsByMap.set(kill.map, (countsByMap.get(kill.map) ?? 0) + 1);
    const sides = countsBySide.get(kill.map) ?? { defense: 0, attack: 0 };
    sides[kill.side] += 1;
    countsBySide.set(kill.map, sides);
  }
  let bestMap = maps[0]?.key ?? '';
  let bestMapCount = -1;
  for (const map of maps) {
    const count = countsByMap.get(map.key) ?? 0;
    if (count > bestMapCount) {
      bestMap = map.key;
      bestMapCount = count;
    }
  }
  const sides = countsBySide.get(bestMap) ?? { defense: 0, attack: 0 };
  const side: Side = sides.defense >= sides.attack ? 'defense' : 'attack';
  return { map: bestMap, side };
}

export function buildMapsLookup(maps: MapsFile): Map<string, MapsFile['maps'][number]> {
  const lookup = new Map<string, MapsFile['maps'][number]>();
  for (const map of maps.maps) {
    lookup.set(map.key, map);
  }
  return lookup;
}

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request for ${url} failed with HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}
