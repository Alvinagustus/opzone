import type { KillRecord, PlacedUtility, Point } from '../types';
import { segmentIntersectsCircle, segmentIntersectsSegment } from '../geometry';

export interface BlockStats {
  activeKills: number;
  blockedKills: number;
  deniedPercent: number;
  blocked: boolean[];
  perUtility: number[];
  utilityCount: number;
}

export function emptyBlockStats(): BlockStats {
  return {
    activeKills: 0,
    blockedKills: 0,
    deniedPercent: 0,
    blocked: [],
    perUtility: [],
    utilityCount: 0,
  };
}

export function utilityBlocksSegment(utility: PlacedUtility, p1: Point, p2: Point): boolean {
  if (utility.kind === 'circle') {
    return segmentIntersectsCircle(p1, p2, { x: utility.x, y: utility.y }, utility.radius);
  }
  return segmentIntersectsSegment(
    p1,
    p2,
    { x: utility.ax, y: utility.ay },
    { x: utility.bx, y: utility.by },
  );
}

export function computeBlockStats(
  kills: readonly KillRecord[],
  utilities: readonly PlacedUtility[],
): BlockStats {
  const blocked: boolean[] = new Array(kills.length).fill(false);
  const perUtility: number[] = new Array(utilities.length).fill(0);
  let blockedKills = 0;
  for (let i = 0; i < kills.length; i++) {
    const kill = kills[i];
    const p1: Point = { x: kill.op_x, y: kill.op_y };
    const p2: Point = { x: kill.vic_x, y: kill.vic_y };
    let hit = false;
    for (let j = 0; j < utilities.length; j++) {
      if (utilityBlocksSegment(utilities[j], p1, p2)) {
        perUtility[j] += 1;
        hit = true;
      }
    }
    if (hit) {
      blocked[i] = true;
      blockedKills += 1;
    }
  }
  const activeKills = kills.length;
  const rawPercent = activeKills === 0 ? 0 : (blockedKills / activeKills) * 100;
  const deniedPercent = Number.isFinite(rawPercent) ? rawPercent : 0;
  return {
    activeKills,
    blockedKills,
    deniedPercent,
    blocked,
    perUtility,
    utilityCount: utilities.length,
  };
}

export function formatPercent(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) {
    return '0%';
  }
  return `${percent.toFixed(1)}%`;
}
