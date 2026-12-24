import type {
  DeathRecord,
  KillCluster,
  MapMeta,
  PlacedUtility,
  Point,
  UvPoint,
  UtilityHandle,
} from '../types';
import { gameToMinimap, minimapToGame } from '../geometry';
import { circleContains } from '../data/utilities';

export const HANDLE_HIT_PX = 14;
export const MARKER_HIT_PX = 10;
export const CLUSTER_HIT_PX = 16;

export type MapHit =
  | { kind: 'handle'; utilityId: number; handle: UtilityHandle }
  | { kind: 'death'; death: DeathRecord; distance: number }
  | { kind: 'cluster'; cluster: KillCluster; distance: number }
  | { kind: 'circle'; utilityId: number };

/**
 * Convert a viewport pointer position to minimap (u, v) clamped to [0, 1].
 * The CSS box is the drawing surface: the canvas backing store scales by DPR
 * inside draw(), so all hit thresholds are CSS pixels.
 */
export function eventToUv(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): UvPoint {
  const width = rect.width || 1;
  const height = rect.height || 1;
  return {
    u: Math.min(1, Math.max(0, (clientX - rect.left) / width)),
    v: Math.min(1, Math.max(0, (clientY - rect.top) / height)),
  };
}

/** Map a game-unit point to CSS pixel coordinates inside the canvas box. */
export function gameToScreen(point: Point, map: MapMeta, width: number, height: number): Point {
  const { u, v } = gameToMinimap(point.x, point.y, map);
  return { x: u * width, y: v * height };
}

/** True when the UV point falls inside a circular utility's game-unit radius. */
export function circleContainsUv(utility: PlacedUtility, uv: UvPoint, map: MapMeta): boolean {
  if (utility.kind !== 'circle') {
    return false;
  }
  return circleContains(utility, minimapToGame(uv.u, uv.v, map));
}

function screenDistanceTo(screen: Point, px: number, py: number): number {
  return Math.hypot(screen.x - px, screen.y - py);
}

/** Handle under the pointer, scanning placed utilities topmost first. */
export function hitUtilityHandle(
  utilities: readonly PlacedUtility[],
  uv: UvPoint,
  map: MapMeta,
  width: number,
  height: number,
  tolerancePx = HANDLE_HIT_PX,
): { utilityId: number; handle: UtilityHandle } | null {
  const px = uv.u * width;
  const py = uv.v * height;
  for (let i = utilities.length - 1; i >= 0; i--) {
    const utility = utilities[i];
    if (utility.kind === 'circle') {
      const screen = gameToScreen({ x: utility.x, y: utility.y }, map, width, height);
      if (screenDistanceTo(screen, px, py) <= tolerancePx) {
        return { utilityId: utility.id, handle: 'center' };
      }
      continue;
    }
    const handles: [UtilityHandle, Point][] = [
      ['a', { x: utility.ax, y: utility.ay }],
      ['b', { x: utility.bx, y: utility.by }],
    ];
    for (const [handle, point] of handles) {
      const screen = gameToScreen(point, map, width, height);
      if (screenDistanceTo(screen, px, py) <= tolerancePx) {
        return { utilityId: utility.id, handle };
      }
    }
  }
  return null;
}

/** Circle body under the pointer (game-unit containment), topmost first. */
export function hitCircleBody(
  utilities: readonly PlacedUtility[],
  uv: UvPoint,
  map: MapMeta,
): { utilityId: number } | null {
  for (let i = utilities.length - 1; i >= 0; i--) {
    const utility = utilities[i];
    if (circleContainsUv(utility, uv, map)) {
      return { utilityId: utility.id };
    }
  }
  return null;
}

export function nearestDeath(
  uv: UvPoint,
  map: MapMeta,
  deaths: readonly DeathRecord[],
  width: number,
  height: number,
  tolerancePx = MARKER_HIT_PX,
): { death: DeathRecord; distance: number } | null {
  const px = uv.u * width;
  const py = uv.v * height;
  let best: { death: DeathRecord; distance: number } | null = null;
  for (const death of deaths) {
    const screen = gameToScreen({ x: death.x, y: death.y }, map, width, height);
    const distance = screenDistanceTo(screen, px, py);
    if (distance <= tolerancePx && (best === null || distance < best.distance)) {
      best = { death, distance };
    }
  }
  return best;
}

export function nearestCluster(
  uv: UvPoint,
  map: MapMeta,
  clusters: readonly KillCluster[],
  width: number,
  height: number,
  tolerancePx = CLUSTER_HIT_PX,
): { cluster: KillCluster; distance: number } | null {
  const px = uv.u * width;
  const py = uv.v * height;
  let best: { cluster: KillCluster; distance: number } | null = null;
  for (const cluster of clusters) {
    if (cluster.count < 2) {
      continue;
    }
    const screen = gameToScreen({ x: cluster.x, y: cluster.y }, map, width, height);
    const distance = screenDistanceTo(screen, px, py);
    if (distance <= tolerancePx && (best === null || distance < best.distance)) {
      best = { cluster, distance };
    }
  }
  return best;
}

/**
 * Nearest marker under the pointer: a death cross or a cluster badge.
 * The nearest one wins; ties go to the cluster badge.
 */
export function hitMarker(
  uv: UvPoint,
  map: MapMeta,
  deaths: readonly DeathRecord[],
  clusters: readonly KillCluster[],
  width: number,
  height: number,
): MapHit | null {
  const deathHit = nearestDeath(uv, map, deaths, width, height);
  const clusterHit = nearestCluster(uv, map, clusters, width, height);
  if (clusterHit && (!deathHit || clusterHit.distance <= deathHit.distance)) {
    return { kind: 'cluster', ...clusterHit };
  }
  if (deathHit) {
    return { kind: 'death', ...deathHit };
  }
  return null;
}

/**
 * Single click-resolution priority walk: drag handle, then death cross or
 * cluster badge, then circle body. Returns null when the click should place a
 * new utility.
 */
export function resolveMapHit(input: {
  uv: UvPoint;
  map: MapMeta;
  width: number;
  height: number;
  utilities: readonly PlacedUtility[];
  deaths: readonly DeathRecord[];
  clusters: readonly KillCluster[];
  allowMarkers: boolean;
}): MapHit | null {
  const { uv, map, width, height, utilities, deaths, clusters, allowMarkers } = input;
  const handleHit = hitUtilityHandle(utilities, uv, map, width, height);
  if (handleHit) {
    return { kind: 'handle', ...handleHit };
  }
  if (!allowMarkers) {
    return null;
  }
  const markerHit = hitMarker(uv, map, deaths, clusters, width, height);
  if (markerHit) {
    return markerHit;
  }
  const circleHit = hitCircleBody(utilities, uv, map);
  if (circleHit) {
    return { kind: 'circle', ...circleHit };
  }
  return null;
}
