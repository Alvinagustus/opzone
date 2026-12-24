import type {
  CircuitFilter,
  DeathRecord,
  Filters,
  KillRecord,
  PhaseBucket,
  Side,
  Team,
  TeamFilter,
} from '../types';
import { playerLabel, sideLabel } from '../format';

export const CIRCUIT_LABELS: Record<CircuitFilter, string> = {
  all: 'All circuits',
  vct: 'VCT',
  gc: 'Game Changers',
};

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

const ROUND_PHASE_EARLY_CUTOFF = 20;
const ROUND_PHASE_MID_CUTOFF = 45;

export function gcTeamIds(teams: readonly Team[]): Set<string> {
  const ids = new Set<string>();
  for (const team of teams) {
    if (team.is_gc) {
      ids.add(team.id);
    }
  }
  return ids;
}

export function filterTeamsByCircuit(
  teams: readonly Team[],
  circuit: CircuitFilter = 'all',
): Team[] {
  if (circuit === 'gc') {
    return teams.filter((team) => team.is_gc);
  }
  if (circuit === 'vct') {
    return teams.filter((team) => !team.is_gc);
  }
  return [...teams];
}

export function matchesCircuit(
  teamId: string,
  circuit: CircuitFilter | undefined,
  gcIds?: ReadonlySet<string>,
): boolean {
  if (!circuit || circuit === 'all' || !gcIds) {
    return true;
  }
  const isGc = gcIds.has(teamId);
  return circuit === 'gc' ? isGc : !isGc;
}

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

function matchesFilters(
  record: FilterableRecord,
  filters: Filters,
  gcIds?: ReadonlySet<string>,
): boolean {
  if (filters.team !== 'all') {
    if (record.team_id !== filters.team) {
      return false;
    }
  } else if (!matchesCircuit(record.team_id, filters.circuit, gcIds)) {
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

export function filterKills(
  kills: readonly KillRecord[],
  filters: Filters,
  gcIds?: ReadonlySet<string>,
): KillRecord[] {
  return kills.filter((kill) => matchesFilters(kill, filters, gcIds));
}

export function filterDeaths(
  deaths: readonly DeathRecord[],
  filters: Filters,
  gcIds?: ReadonlySet<string>,
): DeathRecord[] {
  return deaths.filter((death) => matchesFilters(death, filters, gcIds));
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
  circuit: CircuitFilter = 'all',
  gcIds?: ReadonlySet<string>,
): string[] {
  const names = new Set<string>();
  for (const kill of kills) {
    const teamMatches =
      team !== 'all' ? kill.team_id === team : matchesCircuit(kill.team_id, circuit, gcIds);
    if (teamMatches && kill.map === map && kill.side === side) {
      names.add(kill.player);
    }
  }
  return [...names].sort(
    (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || a.localeCompare(b, 'en'),
  );
}

export function filtersSummary(filters: Filters, teamLabel: string, mapLabel: string): string {
  return [
    teamLabel,
    mapLabel,
    sideLabel(filters.side),
    playerLabel(filters.player),
    PHASE_LABELS[filters.phase],
  ].join(' | ');
}
