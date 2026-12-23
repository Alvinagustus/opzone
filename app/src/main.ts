import './styles.css';
import type {
  CounterSlice,
  CounterTarget,
  DeathRecord,
  Filters,
  KillCluster,
  KillRecord,
  MapMeta,
  MapsFile,
  OpBundle,
  PlacedUtility,
  RawBundle,
  Team,
  UtilityType,
} from './types';
import { MAX_UTILITIES, NUDGE_STEP, NUDGE_STEP_LARGE } from './constants';
import {
  buildMapsLookup,
  chooseDefaultMapSide,
  decodeBundleWithReport,
  fetchJson,
} from './data/bundle';
import { filterDeaths, filterKills, PHASE_LABELS } from './data/filters';
import { computeBlockStats, emptyBlockStats, formatPercent, type BlockStats } from './data/stats';
import { optimizeSmokes, utilityFromCenter } from './data/solver';
import { clampGamePoint, clusterKills, minimapToGame } from './geometry';
import {
  UTILITY_TYPES,
  createPlacedUtility,
  utilityAnchor,
  utilityLabel,
} from './data/utilities';
import { loadMinimapImage } from './canvas/minimap-image';
import { TacticalMap } from './canvas/tactical-map';
import { Controls } from './components/controls';
import { StatsPanel } from './components/stats-panel';
import { CounterDrawer, type DrawerState } from './components/counter-drawer';
import { formatPoint } from './format';

interface DrawerStore {
  open: boolean;
  slice: CounterSlice | null;
  target: CounterTarget | null;
  subjectLabel: string;
}

interface AppState {
  bundle: OpBundle;
  maps: MapsFile;
  mapLookup: Map<string, MapMeta>;
  filters: Filters;
  selectedTypeId: string;
  utilities: PlacedUtility[];
  selectedUtilityId: number | null;
  showCallouts: boolean;
  nextUtilityId: number;
  killed: KillRecord[];
  deaths: DeathRecord[];
  clusters: KillCluster[];
  stats: BlockStats;
  image: CanvasImageSource | null;
  imageCache: Map<string, CanvasImageSource>;
  imageStatus: 'loading' | 'loaded' | 'error';
  imageMapKey: string;
  drawer: DrawerStore;
}

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

function teamLabel(teams: readonly Team[], teamId: string): string {
  if (teamId === 'all') {
    return 'All Pro Corpus';
  }
  const match = teams.find((team) => team.id === teamId);
  return match ? match.name : `Team ${teamId}`;
}

export function buildDrawerState(
  state: {
    filters: Filters;
    stats: BlockStats;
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
  const sliceDeaths = filterDeaths(state.bundle.deaths, {
    team: slice.teamId ?? 'all',
    map: slice.map,
    side: slice.side,
    player: slice.player ?? 'all',
    phase: slice.phase,
  });
  return {
    filters: state.filters,
    teamLabel: teamLabel(state.bundle.teams, slice.teamId ?? 'all'),
    teamId: slice.teamId,
    player: slice.player,
    mapMeta,
    stats: state.stats,
    utilities: state.utilities,
    deaths: sliceDeaths,
    subjectLabel,
  };
}

function closedDrawer(): DrawerStore {
  return { open: false, slice: null, target: null, subjectLabel: '' };
}

async function boot(): Promise<void> {
  const loading = requireElement<HTMLElement>('app-loading');
  const errorBox = requireElement<HTMLElement>('app-error');
  const shell = requireElement<HTMLElement>('main');

  let state: AppState;
  try {
    const base = import.meta.env.BASE_URL;
    const [maps, rawBundle] = await Promise.all([
      fetchJson<MapsFile>(`${base}data/maps.json`),
      fetchJson<RawBundle>(`${base}data/opzone_bundle.json`),
    ]);
    const { bundle, skippedKills, skippedDeaths } = decodeBundleWithReport(rawBundle);
    if (skippedKills > 0 || skippedDeaths > 0) {
      errorBox.hidden = false;
      errorBox.textContent = `Skipped ${skippedKills} malformed kill rows and ${skippedDeaths} malformed death rows.`;
    }
    const mapLookup = buildMapsLookup(maps);
    const defaultSlice = chooseDefaultMapSide(maps.maps, bundle.kills);
    const filters: Filters = {
      team: 'all',
      map: defaultSlice.map,
      side: defaultSlice.side,
      player: 'all',
      phase: 'all',
    };
    state = {
      bundle,
      maps,
      mapLookup,
      filters,
      selectedTypeId: UTILITY_TYPES[0].id,
      utilities: [],
      selectedUtilityId: null,
      showCallouts: false,
      nextUtilityId: 1,
      killed: [],
      deaths: [],
      clusters: [],
      stats: emptyBlockStats(),
      image: null,
      imageCache: new Map(),
      imageStatus: 'loading',
      imageMapKey: '',
      drawer: closedDrawer(),
    };
  } catch (error) {
    loading.hidden = true;
    errorBox.hidden = false;
    errorBox.textContent = `OpZone data failed to load: ${
      error instanceof Error ? error.message : String(error)
    }`;
    return;
  }

  loading.hidden = true;
  shell.hidden = false;

  const corpusSummary = requireElement<HTMLElement>('corpus-summary');
  corpusSummary.textContent = `${state.bundle.meta.op_kills_count.toLocaleString(
    'en-US',
  )} Operator kills | ${state.bundle.meta.op_deaths_count.toLocaleString(
    'en-US',
  )} Operator deaths | ${state.bundle.meta.series_count.toLocaleString(
    'en-US',
  )} series | ${state.bundle.meta.games_count.toLocaleString('en-US')} games | ${
    state.bundle.teams.length
  } teams | ${state.maps.maps.length} maps`;

  const canvas = requireElement<HTMLCanvasElement>('map-canvas');
  const statsPanel = new StatsPanel();
  const mapTitle = requireElement<HTMLElement>('map-heading');
  const mapSubheading = requireElement<HTMLElement>('map-subheading');
  const calloutToggle = requireElement<HTMLInputElement>('toggle-callouts');
  const retryButton = requireElement<HTMLButtonElement>('retry-image');
  const openDrawerButton = requireElement<HTMLButtonElement>('open-drawer');

  const drawer = new CounterDrawer(
    () => {
      void drawer.copyBrief();
    },
    () => {
      drawer.downloadBrief();
    },
    () => {
      state.drawer = closedDrawer();
      drawer.close();
      openDrawerButton.focus();
    },
  );

  function currentTeamLabel(): string {
    return teamLabel(state.bundle.teams, state.filters.team);
  }

  function currentMapMeta(): MapMeta {
    const mapMeta = state.mapLookup.get(state.filters.map);
    if (!mapMeta) {
      throw new Error(`Unknown map key: ${state.filters.map}`);
    }
    return mapMeta;
  }

  function makeDrawer(
    slice: CounterSlice,
    subjectLabel: string,
  ): DrawerState {
    return buildDrawerState(state, slice, subjectLabel);
  }

  function syncDrawer(): void {
    if (!state.drawer.open || !state.drawer.slice) {
      return;
    }
    drawer.update(makeDrawer(state.drawer.slice, state.drawer.subjectLabel));
  }

  function mapSnapshot() {
    return {
      mapMeta: currentMapMeta(),
      kills: state.killed,
      deaths: state.deaths,
      clusters: state.clusters,
      utilities: state.utilities,
      blocked: state.stats.blocked,
      selectedUtilityId: state.selectedUtilityId,
      showCallouts: state.showCallouts,
      image: state.image,
      imageStatus: state.imageStatus,
    };
  }

  async function loadImageFor(mapMeta: MapMeta): Promise<void> {
    const key = mapMeta.key;
    state.imageMapKey = key;
    const cached = state.imageCache.get(key);
    if (cached) {
      state.image = cached;
      state.imageStatus = 'loaded';
      statsPanel.setNotice('');
      retryButton.hidden = true;
      tacticalMap.update({
        mapMeta,
        kills: state.killed,
        deaths: state.deaths,
        clusters: state.clusters,
        utilities: state.utilities,
        blocked: state.stats.blocked,
        selectedUtilityId: state.selectedUtilityId,
        showCallouts: state.showCallouts,
        image: state.image,
        imageStatus: state.imageStatus,
      });
      return;
    }
    state.image = null;
    state.imageStatus = 'loading';
    statsPanel.setNotice('');
    tacticalMap.update({
      mapMeta,
      kills: state.killed,
      deaths: state.deaths,
      clusters: state.clusters,
      utilities: state.utilities,
      blocked: state.stats.blocked,
      selectedUtilityId: state.selectedUtilityId,
      showCallouts: state.showCallouts,
      image: null,
      imageStatus: 'loading',
    });
    const image = await loadMinimapImage(mapMeta.minimap_url);
    if (state.imageMapKey !== key) {
      return;
    }
    if (image) {
      state.image = image;
      state.imageCache.set(key, image);
      state.imageStatus = 'loaded';
    } else {
      state.image = null;
      state.imageStatus = 'error';
      statsPanel.setNotice(
        `Minimap image for ${mapMeta.name} failed to load. Showing the calibrated grid fallback with the same sightline coordinates. Toggle Callout labels to show callout names.`,
      );
    }
    retryButton.hidden = state.imageStatus !== 'error';
    tacticalMap.update(mapSnapshot());
  }

  function render(): void {
    const mapMeta = currentMapMeta();
    statsPanel.render(state.stats, state.deaths.length, true);
    statsPanel.renderUtilityList(state.utilities, state.selectedUtilityId);
    mapTitle.textContent = mapMeta.name;
    const playerText = state.filters.player === 'all' ? 'All players' : state.filters.player;
    mapSubheading.textContent = `${currentTeamLabel()} | ${
      state.filters.side === 'attack' ? 'Attack' : 'Defense'
    } | ${playerText} | ${PHASE_LABELS[state.filters.phase]}`;
    canvas.setAttribute(
      'aria-label',
      `Tactical minimap for ${mapMeta.name}. ${state.stats.activeKills} active sightlines, ${state.deaths.length} Operator deaths, ${state.stats.blockedKills} blocked. Click to place the selected utility. Click an Operator death cross or a kill cluster badge to open the counter drawer.`,
    );
    if (state.imageMapKey !== mapMeta.key) {
      void loadImageFor(mapMeta);
    }
    retryButton.hidden = state.imageStatus !== 'error';
    tacticalMap.update(mapSnapshot());
    syncDrawer();
  }

  function recompute(): void {
    state.killed = filterKills(state.bundle.kills, state.filters);
    state.deaths = filterDeaths(state.bundle.deaths, state.filters);
    state.clusters = clusterKills(state.killed);
    state.stats = computeBlockStats(state.killed, state.utilities);
    if (!state.utilities.some((utility) => utility.id === state.selectedUtilityId)) {
      state.selectedUtilityId = null;
    }
  }

  function refreshUtilities(announce: boolean, fromDrag = false): void {
    state.utilities = [...state.utilities];
    state.stats = computeBlockStats(state.killed, state.utilities);
    if (fromDrag) {
      statsPanel.showSolverResult(null);
    }
    statsPanel.render(state.stats, state.deaths.length, announce);
    statsPanel.renderUtilityList(state.utilities, state.selectedUtilityId);
    tacticalMap.update(mapSnapshot());
    syncDrawer();
  }

  function openCounterDrawer(target: CounterTarget | null): void {
    const slice: CounterSlice = {
      teamId: target ? target.teamId : state.filters.team === 'all' ? null : state.filters.team,
      map: state.filters.map,
      side: state.filters.side,
      player: target ? target.player : state.filters.player === 'all' ? null : state.filters.player,
      phase: state.filters.phase,
    };
    let subjectLabel = 'Current filter slice';
    if (target) {
      const kind = target.source === 'death' ? 'Op Death marker' : 'Kill cluster';
      subjectLabel = `${kind}: ${target.player} (${teamLabel(
        state.bundle.teams,
        target.teamId,
      )}) at ${formatPoint({ x: target.x, y: target.y })}`;
    }
    state.drawer = { open: true, slice, target, subjectLabel };
    drawer.open(makeDrawer(slice, subjectLabel), true);
  }

  function runOptimizer(k: 1 | 2): void {
    const type: UtilityType = controls.getSelectedType();
    if (type.kind === 'wall') {
      statsPanel.setNotice(
        'Auto-Optimize Smoke is only available for circular smokes. Select one of the circular utility types first.',
      );
      return;
    }
    const beforeBlocked = state.stats.blockedKills;
    const beforePercent = state.stats.deniedPercent;
    const centers = optimizeSmokes(state.killed, type.radius ?? 0, k);
    if (centers.length === 0) {
      statsPanel.showSolverResult(
        `Auto-Optimize found no placeable smoke for k = ${k} on this slice: ${state.killed.length} active sightlines.`,
      );
      statsPanel.setNotice(
        'The solver found no candidate covering any active sightline in this slice.',
      );
      return;
    }
    state.utilities = centers.map((center, index) =>
      utilityFromCenter(type, center, state.nextUtilityId + index),
    );
    state.nextUtilityId += centers.length;
    state.selectedUtilityId = state.utilities[0]?.id ?? null;
    state.stats = computeBlockStats(state.killed, state.utilities);
    statsPanel.setNotice('');
    const centerText = centers
      .map((center, index) => `#${index + 1} ${formatPoint(center)}`)
      .join(', ');
    statsPanel.showSolverResult(
      `Auto-Optimize Smoke (${utilityLabel(type)}, radius ${type.radius} units, k = ${k}): ${centerText}. Before ${beforeBlocked} blocked (${formatPercent(
        beforePercent,
      )}) to after ${state.stats.blockedKills} blocked (${formatPercent(
        state.stats.deniedPercent,
      )}) of ${state.killed.length} active sightlines.`,
    );
    render();
  }

  function deleteSelected(): void {
    if (state.selectedUtilityId === null) {
      return;
    }
    state.utilities = state.utilities.filter(
      (utility) => utility.id !== state.selectedUtilityId,
    );
    state.selectedUtilityId = null;
    statsPanel.setNotice('');
    statsPanel.showSolverResult(null);
    recompute();
    render();
  }

  function clearUtilities(): void {
    state.utilities = [];
    state.selectedUtilityId = null;
    statsPanel.setNotice('');
    statsPanel.showSolverResult(null);
    recompute();
    render();
  }

  const tacticalMap = new TacticalMap(canvas, {
    onPlace: (u, v) => {
      if (state.utilities.length >= MAX_UTILITIES) {
        statsPanel.setNotice(
          `Utility cap reached: ${MAX_UTILITIES} blocking utilities are already placed. Delete one or clear all before placing another.`,
        );
        return;
      }
      const mapMeta = currentMapMeta();
      const type = controls.getSelectedType();
      const game = minimapToGame(u, v, mapMeta);
      const placed = createPlacedUtility(type, game.x, game.y, state.nextUtilityId++, mapMeta);
      state.utilities = [...state.utilities, placed];
      state.selectedUtilityId = placed.id;
      statsPanel.setNotice('');
      statsPanel.showSolverResult(null);
      recompute();
      render();
    },
    onSelectUtility: (id) => {
      state.selectedUtilityId = id;
      statsPanel.renderUtilityList(state.utilities, state.selectedUtilityId);
      tacticalMap.update(mapSnapshot());
    },
    onDrag: (id, handle, gameX, gameY) => {
      const utility = state.utilities.find((item) => item.id === id);
      if (!utility) {
        return;
      }
      const mapMeta = currentMapMeta();
      const clamped = clampGamePoint({ x: gameX, y: gameY }, mapMeta);
      if (utility.kind === 'circle') {
        utility.x = clamped.x;
        utility.y = clamped.y;
        utility.ax = clamped.x;
        utility.ay = clamped.y;
        utility.bx = clamped.x;
        utility.by = clamped.y;
      } else if (handle === 'a') {
        utility.ax = clamped.x;
        utility.ay = clamped.y;
      } else if (handle === 'b') {
        utility.bx = clamped.x;
        utility.by = clamped.y;
      } else {
        const dx = clamped.x - utility.x;
        const dy = clamped.y - utility.y;
        const nextA = clampGamePoint({ x: utility.ax + dx, y: utility.ay + dy }, mapMeta);
        const nextB = clampGamePoint({ x: utility.bx + dx, y: utility.by + dy }, mapMeta);
        utility.ax = nextA.x;
        utility.ay = nextA.y;
        utility.bx = nextB.x;
        utility.by = nextB.y;
      }
      if (utility.kind === 'wall') {
        const anchor = utilityAnchor(utility);
        utility.x = anchor.x;
        utility.y = anchor.y;
      }
      refreshUtilities(false, true);
    },
    onDragEnd: () => {
      refreshUtilities(true);
    },
    onActivateCluster: (cluster) => {
      openCounterDrawer({
        source: 'cluster',
        player: cluster.player,
        teamId: cluster.teamId,
        clusterKey: cluster.key,
        x: cluster.x,
        y: cluster.y,
      });
    },
    onActivateDeath: (death) => {
      openCounterDrawer({
        source: 'death',
        player: death.player,
        teamId: death.team_id,
        x: death.x,
        y: death.y,
      });
    },
    onPointerInfo: (info) => {
      statsPanel.setPointerInfo(info);
    },
  });

  const controls = new Controls(
    {
      onFiltersChange: (filters) => {
        state.filters = filters;
        const reset = controls.renderPlayerOptions();
        if (reset) {
          state.filters = controls.getFilters();
        }
        state.drawer = closedDrawer();
        drawer.close();
        statsPanel.setNotice('');
        statsPanel.showSolverResult(null);
        recompute();
        render();
      },
      onSelectUtilityType: (typeId) => {
        state.selectedTypeId = typeId;
        controls.setSelectedType(typeId);
      },
      onOptimize: (k) => {
        runOptimizer(k);
      },
    },
    {
      teams: state.bundle.teams,
      maps: state.maps.maps,
      allKills: state.bundle.kills,
      filters: state.filters,
      selectedTypeId: state.selectedTypeId,
    },
  );

  const utilityList = requireElement<HTMLOListElement>('utility-list');
  utilityList.addEventListener('utility-select', (event) => {
    state.selectedUtilityId = (event as CustomEvent<number>).detail;
    render();
  });
  utilityList.addEventListener('utility-delete', (event) => {
    const id = (event as CustomEvent<number>).detail;
    state.utilities = state.utilities.filter((utility) => utility.id !== id);
    if (state.selectedUtilityId === id) {
      state.selectedUtilityId = null;
    }
    statsPanel.setNotice('');
    statsPanel.showSolverResult(null);
    recompute();
    render();
  });
  requireElement<HTMLButtonElement>('delete-selected').addEventListener('click', deleteSelected);
  requireElement<HTMLButtonElement>('clear-utilities').addEventListener('click', clearUtilities);
  calloutToggle.addEventListener('change', () => {
    state.showCallouts = calloutToggle.checked;
    render();
  });
  retryButton.addEventListener('click', () => {
    void loadImageFor(currentMapMeta());
  });
  openDrawerButton.addEventListener('click', () => {
    openCounterDrawer(null);
  });

  canvas.addEventListener('keydown', (event) => {
    if (state.selectedUtilityId === null) {
      return;
    }
    const utility = state.utilities.find((item) => item.id === state.selectedUtilityId);
    if (!utility) {
      return;
    }
    const step = event.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
    const mapMeta = currentMapMeta();
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') {
      dx = -step;
    } else if (event.key === 'ArrowRight') {
      dx = step;
    } else if (event.key === 'ArrowUp') {
      dy = step;
    } else if (event.key === 'ArrowDown') {
      dy = -step;
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelected();
      return;
    } else if (event.key === 'Escape') {
      state.selectedUtilityId = null;
      render();
      return;
    } else {
      return;
    }
    event.preventDefault();
    if (utility.kind === 'circle') {
      const next = clampGamePoint({ x: utility.x + dx, y: utility.y + dy }, mapMeta);
      utility.x = next.x;
      utility.y = next.y;
      utility.ax = next.x;
      utility.ay = next.y;
      utility.bx = next.x;
      utility.by = next.y;
    } else {
      const a = clampGamePoint({ x: utility.ax + dx, y: utility.ay + dy }, mapMeta);
      const b = clampGamePoint({ x: utility.bx + dx, y: utility.by + dy }, mapMeta);
      utility.ax = a.x;
      utility.ay = a.y;
      utility.bx = b.x;
      utility.by = b.y;
      const anchor = utilityAnchor(utility);
      utility.x = anchor.x;
      utility.y = anchor.y;
    }
    refreshUtilities(true, true);
  });

  recompute();
  render();
}

void boot();
