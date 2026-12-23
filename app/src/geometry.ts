import type {
  Callout,
  KillCluster,
  KillRecord,
  MapMeta,
  MapTransform,
  Point,
  UvPoint,
} from './types';
import { CLUSTER_GRID_SIZE, SOLVER_GRID_SIZE } from './constants';

export type Segment = [Point, Point];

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

/**
 * Round half to even, matching Python's built-in round() used by
 * pipeline/geometry.py _snap_point.
 */
export function roundHalfToEven(value: number): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  const floor = Math.floor(value);
  const diff = value - floor;
  let result: number;
  if (diff > 0.5) {
    result = floor + 1;
  } else if (diff < 0.5) {
    result = floor;
  } else {
    result = floor % 2 === 0 ? floor : floor + 1;
  }
  return result === 0 ? 0 : result;
}

export function snapToGrid(x: number, y: number, grid: number): Point {
  if (grid <= 0) {
    return { x, y };
  }
  const sx = roundHalfToEven(x / grid) * grid;
  const sy = roundHalfToEven(y / grid) * grid;
  return { x: sx === 0 ? 0 : sx, y: sy === 0 ? 0 : sy };
}

export function segmentLength(p1: Point, p2: Point): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

/**
 * Greedy multi-smoke placement mirroring pipeline/geometry.py find_optimal_smokes.
 * Candidates sit at the quarter, middle and three-quarter points of every uncovered
 * sightline, snapped to a grid. Ties keep the lexicographically smallest candidate.
 */
export function findOptimalSmokes(
  segments: readonly Segment[],
  radius: number,
  k = 1,
  grid = SOLVER_GRID_SIZE,
): Point[] {
  if (k < 1) {
    throw new Error('k must be at least 1');
  }
  if (radius < 0) {
    throw new Error('radius must be non-negative');
  }
  if (!Number.isFinite(radius)) {
    throw new Error('radius must be finite');
  }
  const sightlines: Segment[] = segments.map((segment) => [
    { x: Number(segment[0].x), y: Number(segment[0].y) },
    { x: Number(segment[1].x), y: Number(segment[1].y) },
  ]);
  let remaining = sightlines.map((_, index) => index);
  const chosen: Point[] = [];

  for (let round = 0; round < k; round++) {
    if (remaining.length === 0) {
      break;
    }
    const candidates = new Map<string, Point>();
    for (const index of remaining) {
      const [p1, p2] = sightlines[index];
      for (const t of [0.25, 0.5, 0.75]) {
        const x = p1.x + (p2.x - p1.x) * t;
        const y = p1.y + (p2.y - p1.y) * t;
        const snapped = snapToGrid(x, y, grid);
        candidates.set(`${snapped.x},${snapped.y}`, snapped);
      }
    }
    const ordered = [...candidates.values()].sort((a, b) => a.x - b.x || a.y - b.y);
    let bestCenter: Point | null = null;
    let bestCovered: number[] = [];
    for (const center of ordered) {
      const covered = remaining.filter((index) =>
        segmentIntersectsCircle(
          sightlines[index][0],
          sightlines[index][1],
          center,
          radius,
        ),
      );
      if (covered.length > bestCovered.length) {
        bestCenter = center;
        bestCovered = covered;
      }
    }
    if (bestCenter === null || bestCovered.length === 0) {
      break;
    }
    chosen.push(bestCenter);
    const coveredSet = new Set(bestCovered);
    remaining = remaining.filter((index) => !coveredSet.has(index));
  }
  return chosen;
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
  const clusters = new Map<string, KillCluster>();
  const sums = new Map<string, { x: number; y: number; teams: Map<string, number> }>();
  for (const kill of kills) {
    const gridX = Math.floor(kill.op_x / gridSize);
    const gridY = Math.floor(kill.op_y / gridSize);
    const key = clusterKeyFor(kill.player, kill.side, kill.op_x, kill.op_y, gridSize);
    let cluster = clusters.get(key);
    if (!cluster) {
      cluster = {
        key,
        player: kill.player,
        teamId: kill.team_id,
        side: kill.side,
        gridX,
        gridY,
        x: 0,
        y: 0,
        count: 0,
      };
      clusters.set(key, cluster);
      sums.set(key, { x: 0, y: 0, teams: new Map() });
    }
    cluster.count += 1;
    const sum = sums.get(key) as { x: number; y: number; teams: Map<string, number> };
    sum.x += kill.op_x;
    sum.y += kill.op_y;
    sum.teams.set(kill.team_id, (sum.teams.get(kill.team_id) ?? 0) + 1);
  }
  const list = [...clusters.values()];
  for (const cluster of list) {
    const sum = sums.get(cluster.key) as { x: number; y: number; teams: Map<string, number> };
    cluster.x = sum.x / cluster.count;
    cluster.y = sum.y / cluster.count;
    const rankedTeams = [...sum.teams.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    cluster.teamId = rankedTeams[0]?.[0] ?? cluster.teamId;
  }
  return list;
}
