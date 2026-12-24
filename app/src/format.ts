export function formatCount(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return Math.round(value).toLocaleString('en-US');
}

function formatCoordinate(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  const rounded = Math.round(value * 10) / 10;
  if (Number.isInteger(rounded)) {
    return String(rounded === 0 ? 0 : rounded);
  }
  return rounded.toFixed(1);
}

export function formatPoint(point: { x: number; y: number }): string {
  return `(${formatCoordinate(point.x)}, ${formatCoordinate(point.y)})`;
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds)) {
    return '0.0 s';
  }
  return `${seconds.toFixed(1)} s`;
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) {
    return `rgba(226, 232, 240, ${alpha})`;
  }
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (![r, g, b].every((part) => Number.isFinite(part))) {
    return `rgba(226, 232, 240, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function sideLabel(side: 'attack' | 'defense'): string {
  return side === 'attack' ? 'Attack' : 'Defense';
}

export function playerLabel(player: string): string {
  return player === 'all' ? 'All players' : player;
}
