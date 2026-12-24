import type {
  Callout,
  KillCluster,
  KillRecord,
  MapMeta,
  MapTransform,
  Point,
  UvPoint,
} from './types';
import { CLUSTER_GRID_SIZE } from './constants';

export { roundHalfToEven, snapToGrid } from './grid';
export { findOptimalSmokes } from './geometry-solver';
export type { Segment } from './geometry-solver';

const EPS = 1e-9;

export interface GameBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface NearestCallout {
  callout: Callout;
  distance: number;
}

export function gameToMinimap(x: number, y: number, map: MapTransform): UvPoint {
  const u = y * map.x_multiplier + map.x_scalar_to_add;
  const v = x * map.y_multiplier + map.y_scalar_to_add;
  return { u, v };
}

export function minimapToGame(u: number, v: number, map: MapTransform): Point {
  const y = (u - map.x_scalar_to_add) / map.x_multiplier;
  const x = (v - map.y_scalar_to_add) / map.y_multiplier;
  return { x, y };
}

export function mapBounds(map: MapTransform): GameBounds {
  const corners = [
    minimapToGame(0, 0, map),
    minimapToGame(1, 0, map),
    minimapToGame(0, 1, map),
    minimapToGame(1, 1, map),
  ];
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

export function clampGamePoint(point: Point, map: MapTransform): Point {
  const bounds = mapBounds(map);
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, point.x)),
    y: Math.min(bounds.maxY, Math.max(bounds.minY, point.y)),
  };
}

export function pointSegmentDistanceSq(point: Point, p1: Point, p2: Point): number {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const denom = dx * dx + dy * dy;
  if (denom === 0) {
    const ox = point.x - p1.x;
    const oy = point.y - p1.y;
    return ox * ox + oy * oy;
  }
  let t = ((point.x - p1.x) * dx + (point.y - p1.y) * dy) / denom;
  if (t < 0) {
    t = 0;
  } else if (t > 1) {
    t = 1;
  }
  const cx = p1.x + t * dx;
  const cy = p1.y + t * dy;
  const ox = point.x - cx;
  const oy = point.y - cy;
  return ox * ox + oy * oy;
}

export function segmentIntersectsCircle(
  p1: Point,
  p2: Point,
  center: Point,
  radius: number,
): boolean {
  if (radius < 0) {
    throw new Error('radius must be non-negative');
  }
  return pointSegmentDistanceSq(center, p1, p2) <= radius * radius;
}

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point, point: Point, b: Point): boolean {
  return (
    Math.min(a.x, b.x) - EPS <= point.x &&
    point.x <= Math.max(a.x, b.x) + EPS &&
    Math.min(a.y, b.y) - EPS <= point.y &&
    point.y <= Math.max(a.y, b.y) + EPS
  );
}

export function segmentIntersectsSegment(
  p1: Point,
  p2: Point,
  w1: Point,
  w2: Point,
): boolean {
  const d1 = cross(w1, w2, p1);
  const d2 = cross(w1, w2, p2);
  const d3 = cross(p1, p2, w1);
  const d4 = cross(p1, p2, w2);

  if (
    ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
    ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
  ) {
    return true;
  }
  if (Math.abs(d1) <= EPS && onSegment(w1, p1, w2)) {
    return true;
  }
  if (Math.abs(d2) <= EPS && onSegment(w1, p2, w2)) {
    return true;
  }
  if (Math.abs(d3) <= EPS && onSegment(p1, w1, p2)) {
    return true;
  }
  if (Math.abs(d4) <= EPS && onSegment(p1, w2, p2)) {
    return true;
  }
  return false;
}

export function segmentLength(p1: Point, p2: Point): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

export function nearestCallout(
  mapMeta: Pick<MapMeta, 'callouts'>,
  u: number,
  v: number,
): NearestCallout | null {
  let best: NearestCallout | null = null;
  for (const callout of mapMeta.callouts) {
    const distance = Math.hypot(callout.u - u, callout.v - v);
    if (best === null || distance < best.distance) {
      best = { callout, distance };
    }
  }
  return best;
}

export function calloutLabel(callout: Callout): string {
  return callout.region ? `${callout.name} (${callout.region})` : callout.name;
}

export function nearestCalloutForGame(
  mapMeta: MapMeta,
  x: number,
  y: number,
): NearestCallout | null {
  const { u, v } = gameToMinimap(x, y, mapMeta);
  return nearestCallout(mapMeta, u, v);
}

export function clusterKeyFor(
  player: string,
  side: 'attack' | 'defense',
  x: number,
  y: number,
  gridSize = CLUSTER_GRID_SIZE,
): string {
  const gridX = Math.floor(x / gridSize);
  const gridY = Math.floor(y / gridSize);
  return `${player}|${side}|${gridX}|${gridY}`;
}

/**
 * Group kill anchors by player + side + 500-unit op-anchor grid cell so every
 * cluster carries one player context. Anchor is the mean Operator position.
 */
export function clusterKills(
  kills: readonly KillRecord[],
  gridSize = CLUSTER_GRID_SIZE,
): KillCluster[] {
  interface ClusterAccumulator {
    cluster: KillCluster;
    sumX: number;
    sumY: number;
    teams: Map<string, number>;
  }
  const accumulators = new Map<string, ClusterAccumulator>();
  for (const kill of kills) {
    const key = clusterKeyFor(kill.player, kill.side, kill.op_x, kill.op_y, gridSize);
    let acc = accumulators.get(key);
    if (!acc) {
      acc = {
        cluster: {
          key,
          player: kill.player,
          teamId: kill.team_id,
          side: kill.side,
          x: 0,
          y: 0,
          count: 0,
        },
        sumX: 0,
        sumY: 0,
        teams: new Map(),
      };
      accumulators.set(key, acc);
    }
    acc.cluster.count += 1;
    acc.sumX += kill.op_x;
    acc.sumY += kill.op_y;
    acc.teams.set(kill.team_id, (acc.teams.get(kill.team_id) ?? 0) + 1);
  }
  const list: KillCluster[] = [];
  for (const acc of accumulators.values()) {
    const cluster = acc.cluster;
    cluster.x = acc.sumX / cluster.count;
    cluster.y = acc.sumY / cluster.count;
    let bestTeam = cluster.teamId;
    let bestCount = -1;
    for (const [teamId, count] of acc.teams) {
      if (
        count > bestCount ||
        (count === bestCount && teamId.localeCompare(bestTeam) < 0)
      ) {
        bestTeam = teamId;
        bestCount = count;
      }
    }
    cluster.teamId = bestTeam;
    list.push(cluster);
  }
  return list;
}
