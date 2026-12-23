import type { DeathRecord, Filters, KillRecord, PhaseBucket, Side, TeamFilter } from '../types';
export const PHASE_LABELS: Record<PhaseBucket, string> = {
  all: 'All phases',
  early: '0 to 20 s',
  mid: '20 to 45 s',
  late: '45 s+',
};

export const PHASE_BOUNDS: Record<PhaseBucket, string> = {
  all: 'any round clock',
  early: 'clock_s < 20',
  mid: '20 <= clock_s < 45',
  late: 'clock_s >= 45',
};

export const PHASE_ORDER: readonly PhaseBucket[] = ['all', 'early', 'mid', 'late'];

export const ROUND_PHASE_EARLY_CUTOFF = 20;
export const ROUND_PHASE_MID_CUTOFF = 45;

export function phaseOf(clockS: number): Exclude<PhaseBucket, 'all'> {
  if (clockS < ROUND_PHASE_EARLY_CUTOFF) {
    return 'early';
  }
  if (clockS < ROUND_PHASE_MID_CUTOFF) {
    return 'mid';
  }
  return 'late';
}

export function matchesPhase(clockS: number, phase: PhaseBucket): boolean {
  return phase === 'all' || phaseOf(clockS) === phase;
}

interface FilterableRecord {
  map: string;
  side: Side;
  team_id: string;
  player: string;
  clock_s: number;
}

export function matchesFilters(record: FilterableRecord, filters: Filters): boolean {
  if (filters.team !== 'all' && record.team_id !== filters.team) {
    return false;
  }
  if (record.map !== filters.map) {
    return false;
  }
  if (record.side !== filters.side) {
    return false;
  }
  if (filters.player !== 'all' && record.player !== filters.player) {
    return false;
  }
  return matchesPhase(record.clock_s, filters.phase);
}

export function filterKills(kills: readonly KillRecord[], filters: Filters): KillRecord[] {
  return kills.filter((kill) => matchesFilters(kill, filters));
}

export function filterDeaths(deaths: readonly DeathRecord[], filters: Filters): DeathRecord[] {
  return deaths.filter((death) => matchesFilters(death, filters));
}

/**
 * Player options come from the current Team/Map/Side kill slice, independent
 * of the round phase and of the selected player.
 */
export function playerOptions(
  kills: readonly KillRecord[],
  team: TeamFilter,
  map: string,
  side: Side,
): string[] {
  const names = new Set<string>();
  for (const kill of kills) {
    if ((team === 'all' || kill.team_id === team) && kill.map === map && kill.side === side) {
      names.add(kill.player);
    }
  }
  return [...names].sort(
    (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || a.localeCompare(b, 'en'),
  );
}

export function filtersSummary(filters: Filters, teamLabel: string, mapLabel: string): string {
  const player = filters.player === 'all' ? 'All players' : filters.player;
  return [
    teamLabel,
    mapLabel,
    filters.side === 'attack' ? 'Attack' : 'Defense',
    player,
    PHASE_LABELS[filters.phase],
  ].join(' | ');
}
