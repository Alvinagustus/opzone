import type {
  CircuitFilter,
  Filters,
  MapMeta,
  MapsFile,
  OpBundle,
  PhaseBucket,
  PlacedUtility,
  Side,
} from '../types';
import { MAX_UTILITIES } from '../constants';
import { clampGamePoint } from '../geometry';
import { chooseDefaultLanding } from './bundle';
import { filterTeamsByCircuit, gcTeamIds, playerOptions } from './filters';
import { UTILITY_TYPE_MAP, createCircleUtility } from './utilities';

export interface DecodedUrlState {
  filters: Filters;
  utilities: PlacedUtility[];
  showCallouts: boolean;
}

const KNOWN_PARAMS = ['circuit', 'team', 'map', 'side', 'player', 'phase', 'callouts', 'u'] as const;

function serializeUtility(utility: PlacedUtility): string {
  if (utility.kind === 'circle') {
    return `${utility.typeId}:${Math.round(utility.x)},${Math.round(utility.y)}`;
  }
  return `${utility.typeId}:${Math.round(utility.ax)},${Math.round(utility.ay)},${Math.round(utility.bx)},${Math.round(utility.by)}`;
}

function parseUtilitySpec(
  spec: string,
  id: number,
  mapMeta: MapMeta,
): PlacedUtility | null {
  const colon = spec.indexOf(':');
  if (colon <= 0) {
    return null;
  }
  const typeId = spec.slice(0, colon);
  const type = UTILITY_TYPE_MAP[typeId];
  if (!type) {
    return null;
  }
  const coords = spec
    .slice(colon + 1)
    .split(',')
    .map((part) => Number(part));
  if (type.kind === 'circle') {
    if (coords.length !== 2 || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) {
      return null;
    }
    const clamped = clampGamePoint({ x: coords[0], y: coords[1] }, mapMeta);
    return createCircleUtility(type, clamped.x, clamped.y, id);
  }
  if (
    coords.length !== 4 ||
    coords.some((value) => !Number.isFinite(value))
  ) {
    return null;
  }
  const a = clampGamePoint({ x: coords[0], y: coords[1] }, mapMeta);
  const b = clampGamePoint({ x: coords[2], y: coords[3] }, mapMeta);
  return {
    id,
    typeId: type.id,
    kind: 'wall',
    ax: a.x,
    ay: a.y,
    bx: b.x,
    by: b.y,
  };
}

/** Encode active filters, callout toggle, and placed utilities as URL query parameters. */
export function encodeUrlState(input: {
  filters: Filters;
  utilities: readonly PlacedUtility[];
  showCallouts: boolean;
}): string {
  const params = new URLSearchParams();
  const { filters, utilities, showCallouts } = input;
  if (filters.circuit && filters.circuit !== 'all') {
    params.set('circuit', filters.circuit);
  }
  params.set('team', filters.team);
  params.set('map', filters.map);
  params.set('side', filters.side);
  if (filters.player !== 'all') {
    params.set('player', filters.player);
  }
  if (filters.phase !== 'all') {
    params.set('phase', filters.phase);
  }
  if (showCallouts) {
    params.set('callouts', '1');
  }
  if (utilities.length > 0) {
    params.set(
      'u',
      utilities.slice(0, MAX_UTILITIES).map(serializeUtility).join(';'),
    );
  }
  return params.toString();
}

/**
 * Decode and validate URL query parameters against the loaded bundle and maps.
 * Returns null when no OpZone state parameters are present so the app uses its default landing.
 */
export function decodeUrlState(
  search: string,
  context: {
    bundle: OpBundle;
    maps: MapsFile;
    mapLookup: Map<string, MapMeta>;
  },
): DecodedUrlState | null {
  const params = new URLSearchParams(search);
  if (!KNOWN_PARAMS.some((key) => params.has(key))) {
    return null;
  }

  const landing = chooseDefaultLanding(
    context.bundle.teams,
    context.maps.maps,
    context.bundle.kills,
  );

  const rawCircuit = params.get('circuit');
  const circuit: CircuitFilter =
    rawCircuit === 'vct' || rawCircuit === 'gc' || rawCircuit === 'all' ? rawCircuit : 'all';

  const rawMap = params.get('map');
  const map = rawMap && context.mapLookup.has(rawMap) ? rawMap : landing.map;
  const mapMeta = context.mapLookup.get(map);

  const rawSide = params.get('side');
  const side: Side =
    rawSide === 'attack' || rawSide === 'defense' ? rawSide : landing.side;

  const rawPhase = params.get('phase');
  const phase: PhaseBucket =
    rawPhase === 'all' || rawPhase === 'early' || rawPhase === 'mid' || rawPhase === 'late'
      ? rawPhase
      : 'all';

  const allowedTeams = filterTeamsByCircuit(context.bundle.teams, circuit);
  const rawTeam = params.get('team');
  let team = landing.team;
  if (rawTeam === 'all') {
    team = 'all';
  } else if (rawTeam && allowedTeams.some((item) => item.id === rawTeam)) {
    team = rawTeam;
  } else if (!allowedTeams.some((item) => item.id === team)) {
    team = 'all';
  }

  const gcIds = gcTeamIds(context.bundle.teams);
  const validPlayers = playerOptions(context.bundle.kills, team, map, side, circuit, gcIds);
  const rawPlayer = params.get('player');
  const player = rawPlayer && validPlayers.includes(rawPlayer) ? rawPlayer : 'all';

  const showCallouts = params.get('callouts') === '1';

  const utilities: PlacedUtility[] = [];
  const rawUtilities = params.get('u');
  if (rawUtilities && mapMeta) {
    let nextId = 1;
    for (const spec of rawUtilities.split(';')) {
      if (utilities.length >= MAX_UTILITIES) {
        break;
      }
      const parsed = parseUtilitySpec(spec.trim(), nextId, mapMeta);
      if (parsed) {
        utilities.push(parsed);
        nextId += 1;
      }
    }
  }

  return {
    filters: { circuit, team, map, side, player, phase },
    utilities,
    showCallouts,
  };
}
