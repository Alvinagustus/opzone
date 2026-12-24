import type {
  CircuitFilter,
  CounterSlice,
  CounterTarget,
  DeathRecord,
  Filters,
  KillCluster,
  KillRecord,
  MapMeta,
  MapsFile,
  MapTransform,
  OpBundle,
  PlacedUtility,
  Team,
  UtilityHandle,
} from './types';
import { filterDeaths, filterKills, gcTeamIds, PHASE_LABELS } from './data/filters';
import { computeBlockStats, emptyBlockStats, type BlockStats } from './data/stats';
import { clusterKills, clampGamePoint } from './geometry';
import type { BriefInput } from './data/brief';
import { formatPoint, playerLabel, sideLabel } from './format';
import { NUDGE_STEP, NUDGE_STEP_LARGE } from './constants';

export interface DrawerStore {
  open: boolean;
  slice: CounterSlice | null;
  subjectLabel: string;
}

export interface MapSlice {
  kills: KillRecord[];
  deaths: DeathRecord[];
  clusters: KillCluster[];
  stats: BlockStats;
}

export interface AppState {
  bundle: OpBundle;
  maps: MapsFile;
  mapLookup: Map<string, MapMeta>;
  filters: Filters;
  utilities: PlacedUtility[];
  selectedUtilityId: number | null;
  showCallouts: boolean;
  nextUtilityId: number;
  slice: MapSlice;
  image: CanvasImageSource | null;
  imageCache: Map<string, CanvasImageSource>;
  imageStatus: 'loading' | 'loaded' | 'error';
  imageMapKey: string;
  drawer: DrawerStore;
}

/** Drawer state is a brief input plus the human-readable subject line. */
export interface DrawerState extends BriefInput {
  subjectLabel: string;
}

export function closedDrawer(): DrawerStore {
  return { open: false, slice: null, subjectLabel: '' };
}

export function teamLabel(
  teams: readonly Team[],
  teamId: string,
  circuit: CircuitFilter = 'all',
): string {
  if (teamId === 'all') {
    if (circuit === 'vct') {
      return 'All VCT Teams';
    }
    if (circuit === 'gc') {
      return 'All Game Changers';
    }
    return 'All Pro Corpus';
  }
  const match = teams.find((team) => team.id === teamId);
  return match ? match.name : `Team ${teamId}`;
}

export function filtersFromSlice(slice: CounterSlice): Filters {
  const filters: Filters = {
    team: slice.teamId ?? 'all',
    map: slice.map,
    side: slice.side,
    player: slice.player ?? 'all',
    phase: slice.phase,
  };
  if (slice.circuit !== undefined) {
    filters.circuit = slice.circuit;
  }
  return filters;
}

export function applyFilters(
  state: Pick<AppState, 'filters' | 'utilities' | 'selectedUtilityId'>,
  filters: Filters,
): void {
  if (filters.map !== state.filters.map) {
    state.utilities = [];
    state.selectedUtilityId = null;
  }
  state.filters = filters;
}

/** Derive the filtered kills, deaths, clusters and coverage for a filter set. */
export function deriveSlice(
  bundle: OpBundle,
  filters: Filters,
  utilities: readonly PlacedUtility[],
): MapSlice {
  const gcIds = gcTeamIds(bundle.teams);
  const kills = filterKills(bundle.kills, filters, gcIds);
  const deaths = filterDeaths(bundle.deaths, filters, gcIds);
  return {
    kills,
    deaths,
    clusters: clusterKills(kills),
    stats: computeBlockStats(kills, utilities),
  };
}

export function emptySlice(): MapSlice {
  return {
    kills: [],
    deaths: [],
    clusters: [],
    stats: emptyBlockStats(),
  };
}

/**
 * Build the Counter Drawer / Anti-Op Brief input for one slice. The brief is
 * self-contained: every count in it is computed from the slice's own kills,
 * deaths and the currently placed utilities, never from the UI filter state.
 */
export function buildDrawerState(
  state: {
    filters: Filters;
    utilities: readonly PlacedUtility[];
    mapLookup: Map<string, MapMeta>;
    bundle: OpBundle;
  },
  slice: CounterSlice,
  subjectLabel: string,
): DrawerState {
  const mapMeta = state.mapLookup.get(slice.map);
  if (!mapMeta) {
    throw new Error(`Unknown map key: ${slice.map}`);
  }
  const gcIds = gcTeamIds(state.bundle.teams);
  const sliceFilters = filtersFromSlice(slice);
  const sliceKills = filterKills(state.bundle.kills, sliceFilters, gcIds);
  const sliceDeaths = filterDeaths(state.bundle.deaths, sliceFilters, gcIds);
  return {
    filters: sliceFilters,
    teamLabel: teamLabel(state.bundle.teams, slice.teamId ?? 'all', slice.circuit ?? 'all'),
    mapMeta,
    stats: computeBlockStats(sliceKills, state.utilities),
    utilities: state.utilities,
    deaths: sliceDeaths,
    subjectLabel,
  };
}

/** Drawer heading line for a drawer state. Uses the slice's team/player, not the UI filters. */
export function drawerSubjectLine(state: DrawerState): string {
  return [
    state.subjectLabel,
    state.mapMeta.name,
    sideLabel(state.filters.side),
    playerLabel(state.filters.player),
    PHASE_LABELS[state.filters.phase],
  ].join(' | ');
}

/** Resolve a click target (or the current filters) into drawer store + state. */
export function openDrawerState(
  state: {
    filters: Filters;
    utilities: readonly PlacedUtility[];
    mapLookup: Map<string, MapMeta>;
    bundle: OpBundle;
  },
  target: CounterTarget | null,
): { store: DrawerStore; drawerState: DrawerState } {
  const filters = state.filters;
  let slice: CounterSlice;
  let subjectLabel: string;
  if (target) {
    slice = {
      teamId: target.teamId,
      map: filters.map,
      side: filters.side,
      player: target.player,
      phase: filters.phase,
    };
    const kind = target.source === 'death' ? 'Op Death marker' : 'Kill cluster';
    subjectLabel = `${kind}: ${target.player} (${teamLabel(
      state.bundle.teams,
      target.teamId,
    )}) at ${formatPoint({ x: target.x, y: target.y })}`;
  } else {
    slice = {
      teamId: filters.team === 'all' ? null : filters.team,
      map: filters.map,
      side: filters.side,
      player: filters.player === 'all' ? null : filters.player,
      phase: filters.phase,
      ...(filters.circuit !== undefined ? { circuit: filters.circuit } : {}),
    };
    subjectLabel = 'Current filter slice';
  }
  return {
    store: { open: true, slice, subjectLabel },
    drawerState: buildDrawerState(state, slice, subjectLabel),
  };
}

export interface NudgeAction {
  dx: number;
  dy: number;
  deleteSelected: boolean;
  deselect: boolean;
}

/** Screen right follows game Y and screen down follows game X, with map-specific signs. */
export function nudgeForKey(key: string, shiftKey: boolean, map: MapTransform): NudgeAction | null {
  const step = shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
  const right = Math.sign(map.x_multiplier) * step;
  const down = Math.sign(map.y_multiplier) * step;
  if (key === 'ArrowLeft') {
    return { dx: 0, dy: -right, deleteSelected: false, deselect: false };
  }
  if (key === 'ArrowRight') {
    return { dx: 0, dy: right, deleteSelected: false, deselect: false };
  }
  if (key === 'ArrowUp') {
    return { dx: -down, dy: 0, deleteSelected: false, deselect: false };
  }
  if (key === 'ArrowDown') {
    return { dx: down, dy: 0, deleteSelected: false, deselect: false };
  }
  if (key === 'Delete' || key === 'Backspace') {
    return { dx: 0, dy: 0, deleteSelected: true, deselect: false };
  }
  if (key === 'Escape') {
    return { dx: 0, dy: 0, deleteSelected: false, deselect: true };
  }
  return null;
}

/**
 * Apply a drag to a utility and clamp it to the map. Hit testing only emits
 * 'center' for circles and 'a'/'b' for walls.
 */
export function applyDrag(
  utility: PlacedUtility,
  handle: UtilityHandle,
  gameX: number,
  gameY: number,
  mapMeta: MapMeta,
): void {
  const clamped = clampGamePoint({ x: gameX, y: gameY }, mapMeta);
  if (utility.kind === 'circle') {
    utility.x = clamped.x;
    utility.y = clamped.y;
    return;
  }
  if (handle === 'b') {
    utility.bx = clamped.x;
    utility.by = clamped.y;
    return;
  }
  utility.ax = clamped.x;
  utility.ay = clamped.y;
}

/** Apply a keyboard nudge delta to a utility, clamped to the map. */
export function nudgeUtility(
  utility: PlacedUtility,
  dx: number,
  dy: number,
  mapMeta: MapMeta,
): void {
  if (utility.kind === 'circle') {
    const next = clampGamePoint({ x: utility.x + dx, y: utility.y + dy }, mapMeta);
    utility.x = next.x;
    utility.y = next.y;
    return;
  }
  const a = clampGamePoint({ x: utility.ax + dx, y: utility.ay + dy }, mapMeta);
  const b = clampGamePoint({ x: utility.bx + dx, y: utility.by + dy }, mapMeta);
  utility.ax = a.x;
  utility.ay = a.y;
  utility.bx = b.x;
  utility.by = b.y;
}