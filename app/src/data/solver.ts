import type { KillRecord, Point } from '../types';
import type { Segment } from '../geometry';
import { findOptimalSmokes } from '../geometry';
import { SOLVER_GRID_SIZE } from '../constants';

function sightlineSegments(kills: readonly KillRecord[]): Segment[] {
  return kills.map((kill) => [
    { x: kill.op_x, y: kill.op_y },
    { x: kill.vic_x, y: kill.vic_y },
  ]);
}

/**
 * Run the greedy multi-smoke solver on the current filtered sightlines.
 * Matches pipeline/geometry.py find_optimal_smokes: candidates at 25/50/75% of
 * each uncovered sightline, snapped to a 100-unit grid, lexicographic
 * tie-break, greedy repeat for k rounds.
 */
export function optimizeSmokes(kills: readonly KillRecord[], radius: number, k: 1 | 2): Point[] {
  return findOptimalSmokes(sightlineSegments(kills), radius, k, SOLVER_GRID_SIZE);
}
