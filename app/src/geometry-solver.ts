import type { Point } from './types';
import { SOLVER_GRID_SIZE } from './constants';
import { roundHalfToEven } from './grid';

/**
 * Exact greedy multi-smoke solver, matching pipeline/geometry.py
 * find_optimal_smokes and the original TypeScript implementation.
 *
 * Semantics:
 * - Candidates sit at 25%, 50% and 75% of every uncovered sightline, snapped
 *   to the `grid` lattice with round-half-to-even and deduplicated.
 * - A candidate covers a sightline when the squared minimum distance from the
 *   candidate to the closed segment is <= radius^2.
 * - Ties keep the lexicographically smallest candidate (x, then y).
 * - Up to k rounds; covered sightlines are removed after each pick.
 * - k < 1, radius < 0 and non-finite radius throw; empty segments returns [].
 *
 * Fast path (positive finite grid, finite coordinates, bounded lattice):
 * - Candidates are packed integer lattice indices (x index, y index).
 * - For every sightline, the capsule (radius-r disk swept along the segment)
 *   gives the exact float x-interval it can cover on each candidate lattice
 *   row. Difference arrays accumulate, per candidate cell, an upper bound on
 *   how many sightlines can possibly cover it.
 * - Candidate cells are scored with the exact distance test in descending
 *   upper bound order. The scan stops when the upper bound drops below the
 *   best exact count found. Candidates inside one upper bound level are
 *   visited in lexicographic order and equal counts keep the lexicographically
 *   smallest candidate, so the winner is identical to a full scan.
 * - Covered sightlines are collected only for the winning candidate.
 * - A candidate covering 0 sightlines is never picked, so zero-coverage inputs
 *   still return [].
 *
 * Anything outside the fast path (non-positive grid, non-finite coordinates,
 * oversized lattice, degenerate numeric range) falls back to the reference
 * loop, so observable behavior is identical for every input.
 */
export type Segment = [Point, Point];

const MAX_LATTICE_CELLS = 1 << 20;
const LATTICE_SAFETY = 1e-9;
const LATTICE_RELATIVE_SLACK = 1e-6;
const MAX_FAST_COORD = 1e9;
const MAX_FAST_INDEX = 1e9;

export function findOptimalSmokes(
  segments: readonly Segment[],
  radius: number,
  k = 1,
  grid = SOLVER_GRID_SIZE,
): Point[] {
  if (k < 1) {
    throw new Error('k must be at least 1');
  }
  if (radius < 0) {
    throw new Error('radius must be non-negative');
  }
  if (!Number.isFinite(radius)) {
    throw new Error('radius must be finite');
  }
  const n = segments.length;
  if (n === 0) {
    return [];
  }
  const x1 = new Float64Array(n);
  const y1 = new Float64Array(n);
  const x2 = new Float64Array(n);
  const y2 = new Float64Array(n);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  const denom = new Float64Array(n);
  const len = new Float64Array(n);
  let maxCoord = 1;
  let usable = true;
  for (let i = 0; i < n; i++) {
    const segment = segments[i];
    const ax = Number(segment[0].x);
    const ay = Number(segment[0].y);
    const bx = Number(segment[1].x);
    const by = Number(segment[1].y);
    if (
      !Number.isFinite(ax) ||
      !Number.isFinite(ay) ||
      !Number.isFinite(bx) ||
      !Number.isFinite(by)
    ) {
      usable = false;
      break;
    }
    x1[i] = ax;
    y1[i] = ay;
    x2[i] = bx;
    y2[i] = by;
    const ddx = bx - ax;
    const ddy = by - ay;
    dx[i] = ddx;
    dy[i] = ddy;
    const d = ddx * ddx + ddy * ddy;
    denom[i] = d;
    const length = Math.sqrt(d);
    len[i] = length;
    if (!Number.isFinite(length)) {
      usable = false;
      break;
    }
    const c = Math.max(Math.abs(ax), Math.abs(ay), Math.abs(bx), Math.abs(by));
    if (c > maxCoord) {
      maxCoord = c;
    }
  }
  if (!usable || !(grid > 0) || !Number.isFinite(grid) || maxCoord > MAX_FAST_COORD) {
    return findOptimalSmokesReference(segments, radius, k, grid);
  }
  const r2 = radius * radius;
  const slack = (radius + maxCoord) * LATTICE_RELATIVE_SLACK + LATTICE_SAFETY;
  const ubRadius = radius + slack;
  const ubR2 = ubRadius * ubRadius;
  if (
    !Number.isFinite(r2) ||
    !Number.isFinite(ubRadius) ||
    !Number.isFinite(ubR2) ||
    (radius > 0 && !(ubRadius > radius))
  ) {
    return findOptimalSmokesReference(segments, radius, k, grid);
  }

  // Per-segment constants shared by every round.
  const invDx = new Float64Array(n);
  const invDy = new Float64Array(n);
  const rL = new Float64Array(n);
  const segLoY = new Float64Array(n);
  const segHiY = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const invx = dx[i] !== 0 ? 1 / dx[i] : 0;
    const invy = dy[i] !== 0 ? 1 / dy[i] : 0;
    const rl = ubRadius * len[i];
    if (!Number.isFinite(invx) || !Number.isFinite(invy) || !Number.isFinite(rl)) {
      return findOptimalSmokesReference(segments, radius, k, grid);
    }
    invDx[i] = invx;
    invDy[i] = invy;
    rL[i] = rl;
    segLoY[i] = Math.min(y1[i], y2[i]) - radius - slack;
    segHiY[i] = Math.max(y1[i], y2[i]) + radius + slack;
  }

  const remaining = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    remaining[i] = i;
  }
  let remCount = n;
  const chosen: Point[] = [];

  for (let round = 0; round < k; round++) {
    if (remCount === 0) {
      break;
    }
    // Pack candidates as integer lattice indices.
    const total = remCount * 3;
    const candIX = new Int32Array(total);
    const candIY = new Int32Array(total);
    let m = 0;
    let minIX = Infinity;
    let maxIX = -Infinity;
    let minIY = Infinity;
    let maxIY = -Infinity;
    for (let ri = 0; ri < remCount; ri++) {
      const i = remaining[ri];
      const ax = x1[i];
      const ay = y1[i];
      const ddx = dx[i];
      const ddy = dy[i];
      for (let ti = 0; ti < 3; ti++) {
        const t = ti === 0 ? 0.25 : ti === 1 ? 0.5 : 0.75;
        const ix = roundHalfToEven((ax + ddx * t) / grid);
        const iy = roundHalfToEven((ay + ddy * t) / grid);
        candIX[m] = ix;
        candIY[m] = iy;
        m++;
        if (ix < minIX) minIX = ix;
        if (ix > maxIX) maxIX = ix;
        if (iy < minIY) minIY = iy;
        if (iy > maxIY) maxIY = iy;
      }
    }
    const w = maxIX - minIX + 1;
    const h = maxIY - minIY + 1;
    const cells = w * h;
    if (
      !(cells > 0) ||
      cells > MAX_LATTICE_CELLS ||
      Math.abs(minIX) > MAX_FAST_INDEX ||
      Math.abs(maxIX) > MAX_FAST_INDEX ||
      Math.abs(minIY) > MAX_FAST_INDEX ||
      Math.abs(maxIY) > MAX_FAST_INDEX
    ) {
      return findOptimalSmokesReference(segments, radius, k, grid);
    }
    const minXF = minIX * grid;
    const minYF = minIY * grid;
    const maxYF = (minIY + h - 1) * grid;
    const indexPad = LATTICE_SAFETY + slack / grid;

    const seen = new Uint8Array(cells);
    for (let j = 0; j < m; j++) {
      seen[(candIY[j] - minIY) * w + (candIX[j] - minIX)] = 1;
    }
    const stride = w + 1;
    const ubDiff = new Int32Array(h * stride);

    for (let ri = 0; ri < remCount; ri++) {
      const i = remaining[ri];
      const ax = x1[i];
      const ay = y1[i];
      const bx = x2[i];
      const by = y2[i];
      const ddx = dx[i];
      const ddy = dy[i];
      const d = denom[i];
      const loY = segLoY[i];
      const hiY = segHiY[i];
      if (hiY < minYF || loY > maxYF) {
        continue;
      }
      let gy0 = Math.ceil((loY - minYF) / grid - indexPad);
      let gy1 = Math.floor((hiY - minYF) / grid + indexPad);
      if (gy0 < 0) gy0 = 0;
      if (gy1 > h - 1) gy1 = h - 1;
      if (gy0 > gy1) {
        continue;
      }
      if (d === 0) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const y = (minIY + gy) * grid;
          const dyy = y - ay;
          const w2 = ubR2 - dyy * dyy;
          if (w2 < 0) {
            continue;
          }
          const ww = Math.sqrt(w2);
          let gx0 = Math.ceil((ax - ww - minXF) / grid - indexPad);
          let gx1 = Math.floor((ax + ww - minXF) / grid + indexPad);
          if (gx0 < 0) gx0 = 0;
          if (gx1 > w - 1) gx1 = w - 1;
          if (gx0 <= gx1) {
            const base = gy * stride;
            ubDiff[base + gx0] += 1;
            ubDiff[base + gx1 + 1] -= 1;
          }
        }
        continue;
      }
      const rLi = rL[i];
      const iDx = invDx[i];
      const iDy = invDy[i];
      for (let gy = gy0; gy <= gy1; gy++) {
        const y = (minIY + gy) * grid;
        let lo = Infinity;
        let hi = -Infinity;
        const dya = y - ay;
        const wa2 = ubR2 - dya * dya;
        if (wa2 >= 0) {
          const wa = Math.sqrt(wa2);
          lo = ax - wa;
          hi = ax + wa;
        }
        const dyb = y - by;
        const wb2 = ubR2 - dyb * dyb;
        if (wb2 >= 0) {
          const wb = Math.sqrt(wb2);
          if (bx - wb < lo) lo = bx - wb;
          if (bx + wb > hi) hi = bx + wb;
        }
        let bandLo: number;
        let bandHi: number;
        if (ddy !== 0) {
          const c = ddx * dya;
          if (ddy > 0) {
            bandLo = ax + (c - rLi) * iDy;
            bandHi = ax + (c + rLi) * iDy;
          } else {
            bandLo = ax + (c + rLi) * iDy;
            bandHi = ax + (c - rLi) * iDy;
          }
        } else if (Math.abs(dya) <= ubRadius) {
          bandLo = -Infinity;
          bandHi = Infinity;
        } else {
          bandLo = Infinity;
          bandHi = -Infinity;
        }
        let slabLo: number;
        let slabHi: number;
        if (ddx !== 0) {
          const c = dya * ddy;
          if (ddx > 0) {
            slabLo = ax - c * iDx;
            slabHi = ax + (d - c) * iDx;
          } else {
            slabLo = ax + (d - c) * iDx;
            slabHi = ax - c * iDx;
          }
        } else {
          const c = dya * ddy;
          if (c >= 0 && c <= d) {
            slabLo = -Infinity;
            slabHi = Infinity;
          } else {
            slabLo = Infinity;
            slabHi = -Infinity;
          }
        }
        const plo = bandLo > slabLo ? bandLo : slabLo;
        const phi = bandHi < slabHi ? bandHi : slabHi;
        if (plo <= phi) {
          if (plo < lo) lo = plo;
          if (phi > hi) hi = phi;
        }
        if (lo > hi) {
          continue;
        }
        let gx0 = Math.ceil((lo - minXF) / grid - indexPad);
        let gx1 = Math.floor((hi - minXF) / grid + indexPad);
        if (gx0 < 0) gx0 = 0;
        if (gx1 > w - 1) gx1 = w - 1;
        if (gx0 <= gx1) {
          const base = gy * stride;
          ubDiff[base + gx0] += 1;
          ubDiff[base + gx1 + 1] -= 1;
        }
      }
    }

    // Per-candidate upper bound from the difference array.
    const ub = new Int32Array(cells);
    let maxUB = 0;
    for (let gy = 0; gy < h; gy++) {
      let acc = 0;
      const base = gy * stride;
      const cellBase = gy * w;
      for (let gx = 0; gx < w; gx++) {
        acc += ubDiff[base + gx];
        const cell = cellBase + gx;
        if (seen[cell] === 0) {
          continue;
        }
        ub[cell] = acc;
        if (acc > maxUB) {
          maxUB = acc;
        }
      }
    }

    // Counting sort candidate cells by upper bound, preserving lexicographic
    // (x then y) order inside every level.
    const offsets = new Int32Array(maxUB + 2);
    for (let gx = 0; gx < w; gx++) {
      for (let gy = 0; gy < h; gy++) {
        const cell = gy * w + gx;
        if (seen[cell] === 0) {
          continue;
        }
        offsets[ub[cell] + 1]++;
      }
    }
    for (let level = 0; level < offsets.length - 1; level++) {
      offsets[level + 1] += offsets[level];
    }
    const order = new Int32Array(offsets[offsets.length - 1]);
    const cursor = offsets.slice();
    for (let gx = 0; gx < w; gx++) {
      for (let gy = 0; gy < h; gy++) {
        const cell = gy * w + gx;
        if (seen[cell] === 0) {
          continue;
        }
        order[cursor[ub[cell]]++] = cell;
      }
    }

    let bestCount = 0;
    let bestGX = -1;
    let bestGY = -1;
    for (let level = maxUB; level >= bestCount; level--) {
      const end = offsets[level + 1];
      for (let oi = offsets[level]; oi < end; oi++) {
        const cell = order[oi];
        const gx = cell % w;
        const gy = (cell - gx) / w;
        const px = (minIX + gx) * grid;
        const py = (minIY + gy) * grid;
        let count = 0;
        for (let ri = 0; ri < remCount; ri++) {
          const i = remaining[ri];
          if (pointSegmentDistanceSqFast(px, py, x1[i], y1[i], dx[i], dy[i], denom[i]) <= r2) {
            count++;
          }
        }
        if (
          count > bestCount ||
          (count === bestCount &&
            count > 0 &&
            (bestGX < 0 || gx < bestGX || (gx === bestGX && gy < bestGY)))
        ) {
          bestCount = count;
          bestGX = gx;
          bestGY = gy;
        }
      }
    }

    if (bestGX < 0 || bestCount === 0) {
      break;
    }
    let bestX = (minIX + bestGX) * grid;
    let bestY = (minIY + bestGY) * grid;
    if (bestX === 0) bestX = 0;
    if (bestY === 0) bestY = 0;
    chosen.push({ x: bestX, y: bestY });
    // Collect covered sightlines only for the winning candidate.
    let write = 0;
    for (let ri = 0; ri < remCount; ri++) {
      const i = remaining[ri];
      if (pointSegmentDistanceSqFast(bestX, bestY, x1[i], y1[i], dx[i], dy[i], denom[i]) <= r2) {
        continue;
      }
      remaining[write++] = i;
    }
    remCount = write;
  }
  return chosen;
}

/**
 * Literal reference loop, kept for non-lattice inputs and for parity tests.
 */
export function findOptimalSmokesReference(
  segments: readonly Segment[],
  radius: number,
  k = 1,
  grid = SOLVER_GRID_SIZE,
): Point[] {
  if (k < 1) {
    throw new Error('k must be at least 1');
  }
  if (radius < 0) {
    throw new Error('radius must be non-negative');
  }
  if (!Number.isFinite(radius)) {
    throw new Error('radius must be finite');
  }
  const sightlines = segments.map((segment) => [
    { x: Number(segment[0].x), y: Number(segment[0].y) },
    { x: Number(segment[1].x), y: Number(segment[1].y) },
  ]);
  let remaining = sightlines.map((_, index) => index);
  const chosen: Point[] = [];
  const r2 = radius * radius;
  for (let round = 0; round < k; round++) {
    if (remaining.length === 0) {
      break;
    }
    const candidates = new Map<string, Point>();
    for (const index of remaining) {
      const [p1, p2] = sightlines[index];
      for (const t of [0.25, 0.5, 0.75]) {
        const x = p1.x + (p2.x - p1.x) * t;
        const y = p1.y + (p2.y - p1.y) * t;
        let sx: number;
        let sy: number;
        if (grid <= 0) {
          sx = x;
          sy = y;
        } else {
          sx = roundHalfToEven(x / grid) * grid;
          sy = roundHalfToEven(y / grid) * grid;
          sx = sx === 0 ? 0 : sx;
          sy = sy === 0 ? 0 : sy;
        }
        candidates.set(`${sx},${sy}`, { x: sx, y: sy });
      }
    }
    const ordered = [...candidates.values()].sort((a, b) => a.x - b.x || a.y - b.y);
    let bestCenter: Point | null = null;
    let bestCovered: number[] = [];
    for (const center of ordered) {
      const covered: number[] = [];
      for (const index of remaining) {
        const p1 = sightlines[index][0];
        const p2 = sightlines[index][1];
        const ddx = p2.x - p1.x;
        const ddy = p2.y - p1.y;
        const d = ddx * ddx + ddy * ddy;
        if (pointSegmentDistanceSqFast(center.x, center.y, p1.x, p1.y, ddx, ddy, d) <= r2) {
          covered.push(index);
        }
      }
      if (covered.length > bestCovered.length) {
        bestCenter = center;
        bestCovered = covered;
      }
    }
    if (bestCenter === null || bestCovered.length === 0) {
      break;
    }
    chosen.push(bestCenter);
    const coveredSet = new Set(bestCovered);
    remaining = remaining.filter((index) => !coveredSet.has(index));
  }
  return chosen;
}

function pointSegmentDistanceSqFast(
  px: number,
  py: number,
  ax: number,
  ay: number,
  ddx: number,
  ddy: number,
  d: number,
): number {
  if (d === 0) {
    const ox = px - ax;
    const oy = py - ay;
    return ox * ox + oy * oy;
  }
  let t = ((px - ax) * ddx + (py - ay) * ddy) / d;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const ox = px - (ax + t * ddx);
  const oy = py - (ay + t * ddy);
  return ox * ox + oy * oy;
}
