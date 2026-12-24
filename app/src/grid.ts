import type { Point } from './types';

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
