import type {
  CounterTarget,
  Filters,
  MapMeta,
  MapsFile,
  OpBundle,
  RawBundle,
  UtilityType,
} from './types';
import { MAX_UTILITIES } from './constants';
import {
  buildMapsLookup,
  chooseDefaultLanding,
  decodeBundleWithReport,
  fetchJson,
} from './data/bundle';
import { PHASE_LABELS } from './data/filters';
import { computeBlockStats, formatPercent } from './data/stats';
import { optimizeSmokes } from './data/solver';
import { minimapToGame } from './geometry';
import {
  UTILITY_TYPES,
  createCircleUtility,
  createPlacedUtility,
  utilityLabel,
} from './data/utilities';
import { loadMinimapImage } from './canvas/minimap-image';
import { TacticalMap, type TacticalMapState } from './canvas/tactical-map';
import { Controls } from './components/controls';
import { StatsPanel } from './components/stats-panel';
import { CounterDrawer } from './components/counter-drawer';
import { requireElement } from './dom';
import { applyLegendLabels, applyThemeColors } from './theme';
import {
  applyDrag,
  buildDrawerState,
  closedDrawer,
  deriveSlice,
  emptySlice,
  nudgeForKey,
  nudgeUtility,
  openDrawerState,
  teamLabel,
  type AppState,
} from './state';
import { formatPoint, playerLabel, sideLabel } from './format';

function corpusSummaryText(bundle: OpBundle, maps: MapsFile): string {
  return `${bundle.meta.op_kills_count.toLocaleString(
    'en-US',
  )} Operator kills | ${bundle.meta.op_deaths_count.toLocaleString(
    'en-US',
  )} Operator deaths | ${bundle.meta.series_count.toLocaleString(
    'en-US',
  )} series | ${bundle.meta.games_count.toLocaleString('en-US')} games | ${
    bundle.teams.length
  } teams | ${maps.maps.length} maps`;
}

async function loadAppState(): Promise<AppState> {
  const base = import.meta.env.BASE_URL;
  const [maps, rawBundle] = await Promise.all([
    fetchJson<MapsFile>(`${base}data/maps.json`),
    fetchJson<RawBundle>(`${base}data/opzone_bundle.json`),
  ]);
  const { bundle, skippedKills, skippedDeaths } = decodeBundleWithReport(rawBundle);
  if (skippedKills > 0 || skippedDeaths > 0) {
    const errorBox = requireElement<HTMLElement>('app-error');
    errorBox.hidden = false;
    errorBox.textContent = `Skipped ${skippedKills} malformed kill rows and ${skippedDeaths} malformed death rows.`;
  }
  const landing = chooseDefaultLanding(bundle.teams, maps.maps, bundle.kills);
  const filters: Filters = {
    team: landing.team,
    map: landing.map,
    side: landing.side,
    player: 'all',
    phase: 'all',
  };
  const state: AppState = {
    bundle,
    maps,
    mapLookup: buildMapsLookup(maps),
    filters,
    utilities: [],
    selectedUtilityId: null,
    showCallouts: false,
    nextUtilityId: 1,
    slice: emptySlice(),
    image: null,
    imageCache: new Map(),
    imageStatus: 'loading',
    imageMapKey: '',
    drawer: closedDrawer(),
  };
  state.slice = deriveSlice(bundle, filters, state.utilities);
  return state;
}

export async function boot(): Promise<void> {
  applyThemeColors(document.documentElement);
  applyLegendLabels(document);
  const loading = requireElement<HTMLElement>('app-loading');
  const errorBox = requireElement<HTMLElement>('app-error');
  const shell = requireElement<HTMLElement>('main');

  let state: AppState;
  try {
    state = await loadAppState();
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

  requireElement<HTMLElement>('corpus-summary').textContent = corpusSummaryText(
    state.bundle,
    state.maps,
  );

  const canvas = requireElement<HTMLCanvasElement>('map-canvas');
  const statsPanel = new StatsPanel();
  const mapTitle = requireElement<HTMLElement>('map-heading');
  const mapSubheading = requireElement<HTMLElement>('map-subheading');
  const calloutToggle = requireElement<HTMLInputElement>('toggle-callouts');
  const retryButton = requireElement<HTMLButtonElement>('retry-image');
  const openDrawerButton = requireElement<HTMLButtonElement>('open-drawer');
  const utilityList = requireElement<HTMLOListElement>('utility-list');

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

  function currentMapMeta(): MapMeta {
    const mapMeta = state.mapLookup.get(state.filters.map);
    if (!mapMeta) {
      throw new Error(`Unknown map key: ${state.filters.map}`);
    }
    return mapMeta;
  }

  function mapSnapshot(): TacticalMapState {
    return {
      mapMeta: currentMapMeta(),
      kills: state.slice.kills,
      deaths: state.slice.deaths,
      clusters: state.slice.clusters,
      utilities: state.utilities,
      blocked: state.slice.stats.blocked,
      selectedUtilityId: state.selectedUtilityId,
      showCallouts: state.showCallouts,
      image: state.image,
      imageStatus: state.imageStatus,
    };
  }

  function syncDrawer(): void {
    if (!state.drawer.open || !state.drawer.slice) {
      return;
    }
    drawer.update(
      buildDrawerState(state, state.drawer.slice, state.drawer.subjectLabel),
    );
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
      tacticalMap.update(mapSnapshot());
      return;
    }
    state.image = null;
    state.imageStatus = 'loading';
    statsPanel.setNotice('');
    tacticalMap.update(mapSnapshot());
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
    statsPanel.render(state.slice.stats, state.slice.deaths.length, true);
    statsPanel.renderUtilityList(state.utilities, state.selectedUtilityId);
    mapTitle.textContent = mapMeta.name;
    mapSubheading.textContent = `${teamLabel(state.bundle.teams, state.filters.team)} | ${sideLabel(
      state.filters.side,
    )} | ${playerLabel(state.filters.player)} | ${PHASE_LABELS[state.filters.phase]}`;
    canvas.setAttribute(
      'aria-label',
      `Tactical minimap for ${mapMeta.name}. ${state.slice.stats.activeKills} active sightlines, ${state.slice.deaths.length} Operator deaths, ${state.slice.stats.blockedKills} blocked. Click to place the selected utility. Click an Operator death cross or a kill cluster badge to open the counter drawer.`,
    );
    if (state.imageMapKey !== mapMeta.key) {
      void loadImageFor(mapMeta);
    }
    retryButton.hidden = state.imageStatus !== 'error';
    tacticalMap.update(mapSnapshot());
    syncDrawer();
  }

  function recompute(): void {
    state.slice = deriveSlice(state.bundle, state.filters, state.utilities);
    if (!state.utilities.some((utility) => utility.id === state.selectedUtilityId)) {
      state.selectedUtilityId = null;
    }
  }

  function refreshUtilities(announce: boolean, fromDrag = false): void {
    state.slice = { ...state.slice, stats: computeBlockStats(state.slice.kills, state.utilities) };
    if (fromDrag) {
      statsPanel.showSolverResult(null);
    }
    statsPanel.render(state.slice.stats, state.slice.deaths.length, announce);
    statsPanel.renderUtilityList(state.utilities, state.selectedUtilityId);
    tacticalMap.update(mapSnapshot());
    syncDrawer();
  }

  function openCounterDrawer(target: CounterTarget | null): void {
    const opened = openDrawerState(state, target);
    state.drawer = opened.store;
    drawer.open(opened.drawerState, true);
  }

  function runOptimizer(k: 1 | 2): void {
    const type: UtilityType = controls.getSelectedType();
    if (type.kind === 'wall') {
      statsPanel.setNotice(
        'Auto-Optimize Smoke is only available for circular smokes. Select one of the circular utility types first.',
      );
      return;
    }
    const beforeBlocked = state.slice.stats.blockedKills;
    const beforePercent = state.slice.stats.deniedPercent;
    const centers = optimizeSmokes(state.slice.kills, type.radius, k);
    if (centers.length === 0) {
      statsPanel.showSolverResult(
        `Auto-Optimize found no placeable smoke for k = ${k} on this slice: ${state.slice.kills.length} active sightlines.`,
      );
      statsPanel.setNotice(
        'The solver found no candidate covering any active sightline in this slice.',
      );
      return;
    }
    state.utilities = centers.map((center, index) =>
      createCircleUtility(type, center.x, center.y, state.nextUtilityId + index),
    );
    state.nextUtilityId += centers.length;
    state.selectedUtilityId = state.utilities[0]?.id ?? null;
    state.slice = { ...state.slice, stats: computeBlockStats(state.slice.kills, state.utilities) };
    statsPanel.setNotice('');
    const centerText = centers
      .map((center, index) => `#${index + 1} ${formatPoint(center)}`)
      .join(', ');
    statsPanel.showSolverResult(
      `Auto-Optimize Smoke (${utilityLabel(type)}, radius ${type.radius} units, k = ${k}): ${centerText}. Before ${beforeBlocked} blocked (${formatPercent(
        beforePercent,
      )}) to after ${state.slice.stats.blockedKills} blocked (${formatPercent(
        state.slice.stats.deniedPercent,
      )}) of ${state.slice.kills.length} active sightlines.`,
    );
    render();
  }

  function deleteUtilityById(id: number): void {
    state.utilities = state.utilities.filter((utility) => utility.id !== id);
    if (state.selectedUtilityId === id) {
      state.selectedUtilityId = null;
    }
    statsPanel.setNotice('');
    statsPanel.showSolverResult(null);
    recompute();
    render();
  }

  function deleteSelected(): void {
    if (state.selectedUtilityId === null) {
      return;
    }
    deleteUtilityById(state.selectedUtilityId);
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
      applyDrag(utility, handle, gameX, gameY, currentMapMeta());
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
        state.drawer = closedDrawer();
        drawer.close();
        statsPanel.setNotice('');
        statsPanel.showSolverResult(null);
        recompute();
        render();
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
      selectedTypeId: UTILITY_TYPES[0].id,
    },
  );

  utilityList.addEventListener('utility-select', (event) => {
    state.selectedUtilityId = (event as CustomEvent<number>).detail;
    render();
  });
  utilityList.addEventListener('utility-delete', (event) => {
    deleteUtilityById((event as CustomEvent<number>).detail);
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
    const action = nudgeForKey(event.key, event.shiftKey);
    if (!action) {
      return;
    }
    if (action.deleteSelected) {
      event.preventDefault();
      deleteSelected();
      return;
    }
    if (action.deselect) {
      state.selectedUtilityId = null;
      render();
      return;
    }
    event.preventDefault();
    nudgeUtility(utility, action.dx, action.dy, currentMapMeta());
    refreshUtilities(true, true);
  });

  render();
}
