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

/** Coordinates are integer game units by contract (docs/METHODOLOGY.md). */
function coordinateAt(row: unknown[], index: IndexMap, field: string): number | null {
  const value = row[index[field]];
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function sideAt(row: unknown[], index: IndexMap): Side | null {
  const value = row[index.side];
  return value === 'attack' || value === 'defense' ? value : null;
}

function validateMeta(raw: RawBundle): BundleMeta {
  const meta: unknown = raw.meta;
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
    throw new Error('Bundle meta must be an object.');
  }
  const record = meta as Record<string, unknown>;
  const generatedAt = record.generated_at;
  if (typeof generatedAt !== 'string' || generatedAt.length === 0) {
    throw new Error('Bundle meta.generated_at must be a non-empty string.');
  }
  if (!generatedAt.endsWith('Z') || Number.isNaN(Date.parse(generatedAt))) {
    throw new Error(`Bundle meta.generated_at must be an ISO UTC timestamp ending in Z: ${generatedAt}`);
  }
  const counts: Record<'series_count' | 'games_count' | 'op_kills_count' | 'op_deaths_count', number> = {
    series_count: 0,
    games_count: 0,
    op_kills_count: 0,
    op_deaths_count: 0,
  };
  for (const key of [
    'series_count',
    'games_count',
    'op_kills_count',
    'op_deaths_count',
  ] as const) {
    const value = record[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new Error(`Bundle meta.${key} must be a non-negative integer.`);
    }
    counts[key] = value;
  }
  return { generated_at: generatedAt, ...counts };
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

function decodeKillRow(row: unknown, index: IndexMap): KillRecord | null {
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
  const op_x = coordinateAt(row, index, 'op_x');
  const op_y = coordinateAt(row, index, 'op_y');
  const vic_x = coordinateAt(row, index, 'vic_x');
  const vic_y = coordinateAt(row, index, 'vic_y');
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

function decodeDeathRow(row: unknown, index: IndexMap): DeathRecord | null {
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
  const x = coordinateAt(row, index, 'x');
  const y = coordinateAt(row, index, 'y');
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
  const meta = validateMeta(raw);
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

export interface DefaultLanding {
  team: string;
  map: string;
  side: Side;
  count: number;
}

export const READABLE_SLICE_MIN_KILLS = 10;
export const READABLE_SLICE_MAX_KILLS = 60;

interface SliceCount {
  map: string;
  side: Side;
  count: number;
}

const SIDE_PREFERENCE: readonly Side[] = ['defense', 'attack'];

function isReadableCount(count: number): boolean {
  return count >= READABLE_SLICE_MIN_KILLS && count <= READABLE_SLICE_MAX_KILLS;
}

/** Kill counts per (map, side) in maps.json order, optionally for one team. */
function sliceCountsFor(
  maps: readonly { key: string }[],
  kills: readonly KillRecord[],
  teamId: string | null,
): SliceCount[] {
  const counts = new Map<string, Record<Side, number>>();
  for (const kill of kills) {
    if (teamId !== null && kill.team_id !== teamId) {
      continue;
    }
    const entry = counts.get(kill.map) ?? { defense: 0, attack: 0 };
    entry[kill.side] += 1;
    counts.set(kill.map, entry);
  }
  const slices: SliceCount[] = [];
  for (const map of maps) {
    const entry = counts.get(map.key);
    if (!entry) {
      continue;
    }
    for (const side of SIDE_PREFERENCE) {
      slices.push({ map: map.key, side, count: entry[side] });
    }
  }
  return slices;
}

/**
 * Highest count that passes the predicate. Ties go to Defense first, then to
 * the earliest map in maps.json order (slices are built in that order).
 */
function bestSlice(
  slices: readonly SliceCount[],
  accept: (count: number) => boolean,
): SliceCount | null {
  let best: SliceCount | null = null;
  for (const slice of slices) {
    if (!accept(slice.count)) {
      continue;
    }
    if (best === null || slice.count > best.count) {
      best = slice;
      continue;
    }
    if (slice.count < best.count) {
      continue;
    }
    if (SIDE_PREFERENCE.indexOf(slice.side) < SIDE_PREFERENCE.indexOf(best.side)) {
      best = slice;
    }
  }
  return best;
}

/**
 * Pick the first view: Cloud9 if it has kills, else Cloud9 GC if it has kills,
 * else the whole corpus. For that team, prefer Defense slices with 10 to 60
 * kills (highest count first), then Attack slices in that range, then the
 * highest-count slice of any size. Ties go to Defense, then maps.json order.
 */
export function chooseDefaultLanding(
  teams: readonly Team[],
  maps: readonly { key: string }[],
  kills: readonly KillRecord[],
): DefaultLanding {
  const teamExists = (id: string) => teams.some((team) => team.id === id);
  const teamHasKills = (id: string) => kills.some((kill) => kill.team_id === id);

  let team = 'all';
  if (teamExists(CLOUD9_TEAM_ID) && teamHasKills(CLOUD9_TEAM_ID)) {
    team = CLOUD9_TEAM_ID;
  } else if (teamExists(CLOUD9_GC_TEAM_ID) && teamHasKills(CLOUD9_GC_TEAM_ID)) {
    team = CLOUD9_GC_TEAM_ID;
  }

  if (team !== 'all') {
    const slices = sliceCountsFor(maps, kills, team);
    const readableDefense = bestSlice(
      slices.filter((slice) => slice.side === 'defense'),
      isReadableCount,
    );
    if (readableDefense) {
      return { team, ...readableDefense };
    }
    const readableAttack = bestSlice(
      slices.filter((slice) => slice.side === 'attack'),
      isReadableCount,
    );
    if (readableAttack) {
      return { team, ...readableAttack };
    }
    const densest = bestSlice(slices, () => true);
    if (densest) {
      return { team, ...densest };
    }
  }

  const corpusDensest = bestSlice(sliceCountsFor(maps, kills, null), () => true);
  if (corpusDensest) {
    return { team: 'all', ...corpusDensest };
  }
  return { team: 'all', map: maps[0]?.key ?? '', side: 'defense', count: 0 };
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
