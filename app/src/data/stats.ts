import type { DeathRecord, KillRecord, PlacedUtility, Point } from '../types';
import { segmentIntersectsCircle, segmentIntersectsSegment } from '../geometry';

export interface BlockStats {
  activeKills: number;
  blockedKills: number;
  deniedPercent: number;
  blocked: boolean[];
  perUtility: number[];
  utilityCount: number;
}

export interface RankedCount {
  label: string;
  count: number;
}

export interface CounterDeathSummary {
  totalDeaths: number;
  deathsWithPreUtil: number;
  topPreUtil: RankedCount[];
  topWeapons: RankedCount[];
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
  return {
    activeKills,
    blockedKills,
    deniedPercent: activeKills === 0 ? 0 : (blockedKills / activeKills) * 100,
    blocked,
    perUtility,
    utilityCount: utilities.length,
  };
}

/**
 * Aggregate opponent pre-death utility (counted once per death where the
 * ability appears within the 5 s temporal-proximity window) and killer weapons
 * across a slice of Operator deaths.
 */
export function summarizeCounterDeaths(
  deaths: readonly DeathRecord[],
  topN = 3,
): CounterDeathSummary {
  const utilCounts = new Map<string, number>();
  const weaponCounts = new Map<string, number>();
  let deathsWithPreUtil = 0;

  for (const death of deaths) {
    const weapon = death.killer_weapon ?? 'Ability / other';
    weaponCounts.set(weapon, (weaponCounts.get(weapon) ?? 0) + 1);

    if (death.pre_util.length > 0) {
      deathsWithPreUtil += 1;
      const seenAbilities = new Set<string>();
      for (const cast of death.pre_util) {
        if (!seenAbilities.has(cast.ability)) {
          seenAbilities.add(cast.ability);
          utilCounts.set(cast.ability, (utilCounts.get(cast.ability) ?? 0) + 1);
        }
      }
    }
  }

  const rank = (counts: Map<string, number>): RankedCount[] =>
    [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'))
      .slice(0, topN)
      .map(([label, count]) => ({ label, count }));

  return {
    totalDeaths: deaths.length,
    deathsWithPreUtil,
    topPreUtil: rank(utilCounts),
    topWeapons: rank(weaponCounts),
  };
}

export function formatPercent(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) {
    return '0%';
  }
  return `${percent.toFixed(1)}%`;
}
