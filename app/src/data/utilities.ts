import type {
  CircleUtility,
  MapMeta,
  PlacedUtility,
  Point,
  UtilityType,
  WallUtility,
} from '../types';
import { WALL_DEFAULT_HALF_LENGTH } from '../constants';
import { mapBounds, segmentLength } from '../geometry';

/**
 * VALORANT blocking-utility radii in game units (1 unit = 1 cm, 100 units = 1 m).
 * Omen Dark Cover and Brimstone Sky Smoke: 410. Viper Poison Cloud and Harbor
 * Cove: 450. Astra Nebula: 475. Viper Toxic Screen is a wall segment.
 */
export const UTILITY_TYPES: readonly UtilityType[] = [
  {
    id: 'omen-dark-cover',
    label: 'Dark Cover',
    agent: 'Omen',
    ability: 'Dark Cover',
    kind: 'circle',
    radius: 410,
    color: '#6D5EF5',
  },
  {
    id: 'brimstone-sky-smoke',
    label: 'Sky Smoke',
    agent: 'Brimstone',
    ability: 'Sky Smoke',
    kind: 'circle',
    radius: 410,
    color: '#F2994A',
  },
  {
    id: 'viper-poison-cloud',
    label: 'Poison Cloud',
    agent: 'Viper',
    ability: 'Poison Cloud',
    kind: 'circle',
    radius: 450,
    color: '#5BD06B',
  },
  {
    id: 'harbor-cove',
    label: 'Cove',
    agent: 'Harbor',
    ability: 'Cove',
    kind: 'circle',
    radius: 450,
    color: '#48B6D9',
  },
  {
    id: 'astra-nebula',
    label: 'Nebula',
    agent: 'Astra',
    ability: 'Nebula',
    kind: 'circle',
    radius: 475,
    color: '#C77DFF',
  },
  {
    id: 'viper-toxic-screen',
    label: 'Toxic Screen',
    agent: 'Viper',
    ability: 'Toxic Screen',
    kind: 'wall',
    radius: null,
    color: '#A8D948',
  },
];
export const UTILITY_TYPE_MAP: Record<string, UtilityType> = Object.fromEntries(
  UTILITY_TYPES.map((type) => [type.id, type]),
);

export function utilityTypeById(id: string): UtilityType {
  return UTILITY_TYPE_MAP[id] ?? UTILITY_TYPES[0];
}

export function utilityLabel(type: UtilityType): string {
  return `${type.agent} ${type.ability}`;
}

export function metersLabel(units: number): string {
  const metres = (units / 100).toFixed(2).replace(/\.?0+$/, '');
  return `${metres}m`;
}

/** Short palette subtitle: "4.1m (410u)" for circular types, a clear wall note otherwise. */
export function utilityMetaLabel(type: UtilityType): string {
  if (type.kind === 'wall') {
    return 'Wall segment, 2 draggable ends';
  }
  return `${metersLabel(type.radius)} (${type.radius}u)`;
}

/**
 * Build a circular smoke at a game-unit point. The radius comes from the
 * utility type; a type without a radius falls back to 0.
 */
export function createCircleUtility(
  type: UtilityType,
  x: number,
  y: number,
  id: number,
): CircleUtility {
  return {
    id,
    typeId: type.id,
    kind: 'circle',
    x,
    y,
    radius: type.kind === 'circle' ? type.radius : 0,
  };
}

/**
 * Build a wall from its two endpoints. The midpoint is always derived from
 * the endpoints, never stored.
 */
export function createWallUtility(
  type: UtilityType,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  id: number,
): WallUtility {
  return {
    id,
    typeId: type.id,
    kind: 'wall',
    ax,
    ay,
    bx,
    by,
  };
}

/**
 * Create a placed utility at a game-unit point. Circular smokes use the type
 * radius. The Viper Toxic Screen wall gets a default screen-horizontal segment
 * (constant x, varying y) centered on the point, shifted inward when it would
 * cross the map edge.
 */
export function createPlacedUtility(
  type: UtilityType,
  x: number,
  y: number,
  id: number,
  mapMeta: MapMeta,
): PlacedUtility {
  if (type.kind === 'circle') {
    return createCircleUtility(type, x, y, id);
  }
  const bounds = mapBounds(mapMeta);
  const half = WALL_DEFAULT_HALF_LENGTH;
  const maxSpan = (bounds.maxY - bounds.minY) / 2;
  const effectiveHalf = Math.min(half, maxSpan);
  const centerY = Math.min(bounds.maxY - effectiveHalf, Math.max(bounds.minY + effectiveHalf, y));
  const ax = Math.min(bounds.maxX, Math.max(bounds.minX, x));
  return createWallUtility(type, ax, centerY - effectiveHalf, ax, centerY + effectiveHalf, id);
}

export function wallLength(wall: WallUtility): number {
  return segmentLength({ x: wall.ax, y: wall.ay }, { x: wall.bx, y: wall.by });
}

/** Midpoint of a wall segment, or the center of a circular smoke. */
export function utilityAnchor(utility: PlacedUtility): Point {
  if (utility.kind === 'wall') {
    return { x: (utility.ax + utility.bx) / 2, y: (utility.ay + utility.by) / 2 };
  }
  return { x: utility.x, y: utility.y };
}

/** True when the game-unit point lies inside a circular utility's radius. */
export function circleContains(utility: PlacedUtility, point: Point): boolean {
  if (utility.kind !== 'circle') {
    return false;
  }
  const dx = point.x - utility.x;
  const dy = point.y - utility.y;
  return dx * dx + dy * dy <= utility.radius * utility.radius;
}
