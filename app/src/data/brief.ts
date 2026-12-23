import type { DeathRecord, Filters, MapMeta, PlacedUtility } from '../types';
import type { BlockStats } from './stats';
import { formatPercent } from './stats';
import { formatClock, formatPoint, sideLabel } from '../format';
import { calloutLabel, nearestCalloutForGame } from '../geometry';
import { PHASE_BOUNDS, PHASE_LABELS, filtersSummary } from './filters';
import { utilityAnchor, utilityLabel, utilityTypeById, wallLength } from './utilities';
import { MAX_UTILITIES, PRE_UTIL_WINDOW_SECONDS } from '../constants';

export const BRIEF_FILENAME = 'opzone-anti-op-brief.md';

export interface BriefInput {
  filters: Filters;
  teamLabel: string;
  teamId?: string | null;
  mapMeta: MapMeta;
  stats: BlockStats;
  utilities: readonly PlacedUtility[];
  deaths: readonly DeathRecord[];
  player: string | null;
}

function utilityLine(utility: PlacedUtility, index: number, mapMeta: MapMeta): string {
  const type = utilityTypeById(utility.typeId);
  const kindText = type.kind === 'wall' ? 'wall segment' : 'circular smoke';
  const label = `${index + 1}. ${utilityLabel(type)} (${kindText})`;
  if (utility.kind === 'circle') {
    const nearest = nearestCalloutForGame(mapMeta, utility.x, utility.y);
    const calloutText = nearest ? calloutLabel(nearest.callout) : 'no callouts on this map';
    return (
      `- ${label}` +
      ` | radius ${utility.radius} units (${(utility.radius / 100).toFixed(2)} m)` +
      ` | center ${formatPoint({ x: utility.x, y: utility.y })}` +
      ` | nearest callout: ${calloutText}`
    );
  }
  const anchor = utilityAnchor(utility);
  const nearest = nearestCalloutForGame(mapMeta, anchor.x, anchor.y);
  const calloutText = nearest ? calloutLabel(nearest.callout) : 'no callouts on this map';
  const length = wallLength(utility);
  return (
    `- ${label}` +
    ` | length ${Math.round(length)} units (${(length / 100).toFixed(2)} m)` +
    ` | endpoint A ${formatPoint({ x: utility.ax, y: utility.ay })}` +
    ` | endpoint B ${formatPoint({ x: utility.bx, y: utility.by })}` +
    ` | nearest callout: ${calloutText}`
  );
}

function preUtilText(death: DeathRecord): string {
  if (death.pre_util.length === 0) {
    return 'none';
  }
  return death.pre_util
    .map((cast) => `${cast.ability} (${cast.agent}, ${cast.dt_s.toFixed(1)} s before)`)
    .join('; ');
}

function deathLine(death: DeathRecord): string {
  const weapon = death.killer_weapon ?? 'none (ability or no weapon delta)';
  return (
    `- series ${death.series_id} | ${death.round_id} | clock ${formatClock(death.clock_s)}` +
    ` | player ${death.player} (${death.agent}) | killer_weapon ${weapon}` +
    ` | pre_util: ${preUtilText(death)}`
  );
}

export function buildBriefMarkdown(input: BriefInput): string {
  const { filters, teamLabel, mapMeta, stats, utilities, deaths, player } = input;
  const playerText = player ?? (filters.player === 'all' ? 'All players' : filters.player);
  const effectiveFilters: Filters = {
    ...filters,
    team: input.teamId ?? filters.team,
    player: player ?? filters.player,
  };
  const lines: string[] = [];
  lines.push('# OpZone Anti-Op Brief');
  lines.push('');
  lines.push(`Map: ${mapMeta.name} (${mapMeta.key})`);
  lines.push(`Team: ${teamLabel}`);
  lines.push(`Side: ${sideLabel(filters.side)}`);
  lines.push(`Player: ${playerText}`);
  lines.push(`Round phase: ${PHASE_LABELS[filters.phase]} (${PHASE_BOUNDS[filters.phase]})`);
  lines.push(`Filter summary: ${filtersSummary(effectiveFilters, teamLabel, mapMeta.name)}`);
  lines.push('');
  lines.push('## Sightline coverage');
  lines.push(`- Active sightlines: ${stats.activeKills}`);
  lines.push(`- Blocked sightlines: ${stats.blockedKills}`);
  lines.push(`- % Sightlines Denied: ${formatPercent(stats.deniedPercent)}`);
  lines.push(`- Pro Kills Prevented: ${stats.blockedKills}`);
  lines.push(`- Placed utilities: ${utilities.length} of ${MAX_UTILITIES}`);
  lines.push('');
  lines.push('## Placed utilities');
  if (utilities.length === 0) {
    lines.push('- none');
  } else {
    utilities.forEach((utility, index) => {
      lines.push(utilityLine(utility, index, mapMeta));
    });
  }
  lines.push('');
  lines.push('## Counter rounds (Operator deaths in this slice)');
  lines.push(
    `Deaths: ${deaths.length}. pre_util entries are opponent utility casts recorded within ${PRE_UTIL_WINDOW_SECONDS} seconds before the death,`,
  );
  lines.push(
    'i.e. temporal proximity only. They are not confirmed to have blinded, hit or killed the Operator holder.',
  );
  if (deaths.length === 0) {
    lines.push('- no Operator deaths recorded for this slice');
  } else {
    for (const death of deaths) {
      lines.push(deathLine(death));
    }
  }
  lines.push('');
  lines.push('## Notes');
  lines.push('- Coordinates are VALORANT game units: 1 unit = 1 cm, 100 units = 1 m.');
  lines.push('- Sightline math is a 2D horizontal projection; it does not model elevation or one-way smoke physics.');
  lines.push(
    `- Calibration: u = y * ${mapMeta.x_multiplier} + ${mapMeta.x_scalar_to_add}, v = x * ${mapMeta.y_multiplier} + ${mapMeta.y_scalar_to_add}.`,
  );
  lines.push('- VALORANT is a trademark of Riot Games, Inc. Map metadata from valorant-api.com.');
  lines.push('');
  return lines.join('\n');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea fallback.
  }
  return legacyCopy(text);
}

export function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-1000px';
  textarea.style.left = '-1000px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

export function downloadMarkdown(text: string, filename = BRIEF_FILENAME): void {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
