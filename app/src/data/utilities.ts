import type { MapMeta, PlacedUtility, Point, UtilityType } from '../types';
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
  return `${metres} m`;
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
    const radius = type.radius ?? 0;
    return {
      id,
      typeId: type.id,
      kind: 'circle',
      x,
      y,
      radius,
      ax: x,
      ay: y,
      bx: x,
      by: y,
    };
  }
  const bounds = mapBounds(mapMeta);
  const half = WALL_DEFAULT_HALF_LENGTH;
  let ay = y - half;
  let by = y + half;
  const span = bounds.maxY - bounds.minY;
  if (span <= half * 2) {
    ay = bounds.minY;
    by = bounds.maxY;
  } else {
    if (ay < bounds.minY) {
      by += bounds.minY - ay;
      ay = bounds.minY;
    }
    if (by > bounds.maxY) {
      ay -= by - bounds.maxY;
      by = bounds.maxY;
    }
  }
  const ax = Math.min(bounds.maxX, Math.max(bounds.minX, x));
  const bx = ax;
  return {
    id,
    typeId: type.id,
    kind: 'wall',
    x: ax,
    y: (ay + by) / 2,
    radius: 0,
    ax,
    ay,
    bx,
    by,
  };
}

export function wallLength(utility: PlacedUtility): number {
  return segmentLength({ x: utility.ax, y: utility.ay }, { x: utility.bx, y: utility.by });
}

export function utilityAnchor(utility: PlacedUtility): Point {
  if (utility.kind === 'wall') {
    return { x: (utility.ax + utility.bx) / 2, y: (utility.ay + utility.by) / 2 };
  }
  return { x: utility.x, y: utility.y };
}
