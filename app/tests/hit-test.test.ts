import { describe, expect, it } from 'vitest';
import {
  CLUSTER_HIT_PX,
  HANDLE_HIT_PX,
  MARKER_HIT_PX,
  eventToUv,
  gameToScreen,
  hitCircleBody,
  hitMarker,
  hitUtilityHandle,
  resolveMapHit,
} from '../src/canvas/hit-test';
import type { MapMeta, UvPoint } from '../src/types';
import { makeCluster, makeDeath, makeSmoke, makeWall } from './fixtures/records';

/**
 * makeTestMap: u = y * 0.0001 + 0.5, v = -x * 0.0001 + 0.5.
 * So game (0, 0) is uv (0.5, 0.5), game (0, 1000) is uv (0.6, 0.5) and
 * game (1000, 0) is uv (0.5, 0.4).
 */
const MAP: MapMeta = {
  uuid: 'u1',
  name: 'Test Map',
  key: 'test',
  map_url: '',
  minimap_url: '',
  x_multiplier: 0.0001,
  y_multiplier: -0.0001,
  x_scalar_to_add: 0.5,
  y_scalar_to_add: 0.5,
  callouts: [],
};

function pxToUv(px: number, py: number, width: number, height: number): UvPoint {
  return { u: px / width, v: py / height };
}

describe('eventToUv', () => {
  it('maps viewport coordinates through the bounding rect', () => {
    const uv = eventToUv(350, 250, { left: 100, top: 50, width: 500, height: 400 });
    expect(uv.u).toBeCloseTo(0.5, 12);
    expect(uv.v).toBeCloseTo(0.5, 12);
  });

  it('uses CSS pixels regardless of backing-store scale', () => {
    // A 1000x1000 backing store displayed at 500x500 CSS px: the pointer at
    // the middle of the CSS box is still uv 0.5 and tolerances stay CSS px.
    const rect = { left: 0, top: 0, width: 500, height: 500 };
    const uv = eventToUv(250, 250, rect);
    expect(uv).toEqual({ u: 0.5, v: 0.5 });
    const utility = makeSmoke(0, 0, 410);
    // 14 CSS px right of center, i.e. 7% of a 500 px box.
    expect(
      hitUtilityHandle([utility], eventToUv(250 + HANDLE_HIT_PX, 250, rect), MAP, 500, 500),
    ).toEqual({ utilityId: 1, handle: 'center' });
  });

  it('clamps to [0, 1] outside the canvas', () => {
    const rect = { left: 100, top: 100, width: 200, height: 200 };
    expect(eventToUv(0, 0, rect)).toEqual({ u: 0, v: 0 });
    expect(eventToUv(1000, 1000, rect)).toEqual({ u: 1, v: 1 });
  });

  it('falls back to a 1x1 box when the rect is degenerate', () => {
    const uv = eventToUv(0, 0, { left: 0, top: 0, width: 0, height: 0 });
    expect(uv).toEqual({ u: 0, v: 0 });
  });
});

describe('gameToScreen', () => {
  it('maps game coordinates to CSS pixels', () => {
    expect(gameToScreen({ x: 0, y: 0 }, MAP, 800, 600)).toEqual({ x: 400, y: 300 });
    expect(gameToScreen({ x: 1000, y: 0 }, MAP, 800, 600)).toEqual({ x: 400, y: 240 });
    expect(gameToScreen({ x: 0, y: 1000 }, MAP, 800, 600)).toEqual({ x: 480, y: 300 });
  });
});

describe('hitUtilityHandle', () => {
  const width = 1000;
  const height = 1000;

  it('hits a circle center handle within the tolerance', () => {
    const circle = makeSmoke(0, 0, 410);
    const inside = pxToUv(500 + HANDLE_HIT_PX, 500, width, height);
    const outside = pxToUv(500 + HANDLE_HIT_PX + 0.01, 500, width, height);
    expect(hitUtilityHandle([circle], inside, MAP, width, height)).toEqual({
      utilityId: 1,
      handle: 'center',
    });
    expect(hitUtilityHandle([circle], outside, MAP, width, height)).toBeNull();
  });

  it('hits wall endpoint handles but not the wall midpoint', () => {
    const wall = makeWall(0, 0, 0, 1000);
    // A at screen (500, 500), B at screen (600, 500).
    expect(hitUtilityHandle([wall], pxToUv(600, 500, width, height), MAP, width, height)).toEqual({
      utilityId: 1,
      handle: 'b',
    });
    expect(hitUtilityHandle([wall], pxToUv(500, 500, width, height), MAP, width, height)).toEqual({
      utilityId: 1,
      handle: 'a',
    });
    expect(hitUtilityHandle([wall], pxToUv(550, 500, width, height), MAP, width, height)).toBeNull();
  });

  it('returns the topmost utility when handles overlap', () => {
    const lower = makeSmoke(0, 0, 410, { id: 1 });
    const upper = makeSmoke(0, 0, 410, { id: 2 });
    expect(hitUtilityHandle([lower, upper], { u: 0.5, v: 0.5 }, MAP, width, height)).toEqual({
      utilityId: 2,
      handle: 'center',
    });
  });

  it('honours a custom tolerance', () => {
    const circle = makeSmoke(0, 0, 410);
    const uv = pxToUv(505, 500, width, height);
    expect(hitUtilityHandle([circle], uv, MAP, width, height, 4)).toBeNull();
    expect(hitUtilityHandle([circle], uv, MAP, width, height, 6)).toEqual({
      utilityId: 1,
      handle: 'center',
    });
  });
});

describe('circle body containment', () => {
  it('uses game-unit radius, not screen distance', () => {
    const circle = makeSmoke(0, 0, 410);
    // game (0, 409) is inside, game (0, 411) is outside; both are within 5 px.
    expect(hitCircleBody([circle], pxToUv(500, 500 + 409 * 0.1, 1000, 1000), MAP)).toEqual({
      utilityId: 1,
    });
    expect(hitCircleBody([circle], pxToUv(500, 500 + 411 * 0.1, 1000, 1000), MAP)).toBeNull();
  });

  it('ignores wall utilities', () => {
    const wall = makeWall(0, 0, 0, 1000);
    expect(hitCircleBody([wall], { u: 0.55, v: 0.5 }, MAP)).toBeNull();
  });

  it('returns the topmost circle', () => {
    const lower = makeSmoke(0, 0, 410, { id: 1 });
    const upper = makeSmoke(0, 0, 410, { id: 2 });
    expect(hitCircleBody([lower, upper], { u: 0.5, v: 0.5 }, MAP)).toEqual({ utilityId: 2 });
  });
});

describe('marker priority', () => {
  const width = 1000;
  const height = 1000;

  it('hits a death within MARKER_HIT_PX', () => {
    const death = makeDeath({ x: 0, y: 0 });
    const inside = pxToUv(500 + MARKER_HIT_PX, 500, width, height);
    const outside = pxToUv(500 + MARKER_HIT_PX + 0.01, 500, width, height);
    const hit = hitMarker(inside, MAP, [death], [], width, height);
    expect(hit?.kind).toBe('death');
    expect(hitMarker(outside, MAP, [death], [], width, height)).toBeNull();
  });

  it('ignores clusters with fewer than 2 kills', () => {
    const single = makeCluster({ count: 1, x: 0, y: 0 });
    expect(hitMarker({ u: 0.5, v: 0.5 }, MAP, [], [single], width, height)).toBeNull();
    const pair = makeCluster({ count: 2, x: 0, y: 0 });
    expect(hitMarker({ u: 0.5, v: 0.5 }, MAP, [], [pair], width, height)?.kind).toBe('cluster');
  });

  it('prefers the nearer marker and the cluster on ties', () => {
    const death = makeDeath({ x: 0, y: 0 }); // screen (500, 500)
    const cluster = makeCluster({ x: 0, y: 100 }); // screen (510, 500)
    // Click near the death: death is 1 px away, cluster is 9 px away.
    expect(
      hitMarker(pxToUv(501, 500, width, height), MAP, [death], [cluster], width, height)?.kind,
    ).toBe('death');
    // Click near the cluster: cluster is 1 px away, death is 9 px away.
    expect(
      hitMarker(pxToUv(509, 500, width, height), MAP, [death], [cluster], width, height)?.kind,
    ).toBe('cluster');
    // Exactly halfway (both 5 px away, both within tolerance): the cluster wins.
    expect(
      hitMarker(pxToUv(505, 500, width, height), MAP, [death], [cluster], width, height)?.kind,
    ).toBe('cluster');
  });

  it('accepts a cluster within CLUSTER_HIT_PX but not beyond it', () => {
    const cluster = makeCluster({ x: 0, y: 0 });
    expect(
      hitMarker(pxToUv(500 + CLUSTER_HIT_PX, 500, width, height), MAP, [], [cluster], width, height)
        ?.kind,
    ).toBe('cluster');
    expect(
      hitMarker(
        pxToUv(500 + CLUSTER_HIT_PX + 0.01, 500, width, height),
        MAP,
        [],
        [cluster],
        width,
        height,
      ),
    ).toBeNull();
  });

  it('returns null with no markers', () => {
    expect(hitMarker({ u: 0.5, v: 0.5 }, MAP, [], [], width, height)).toBeNull();
  });
});

describe('resolveMapHit priority', () => {
  const width = 1000;
  const height = 1000;
  const circle = makeSmoke(0, 0, 410, { id: 1 });
  const wall = makeWall(0, 0, 0, 1000, { id: 2 });
  const death = makeDeath({ x: 0, y: 0 });
  const cluster = makeCluster({ x: 0, y: 0, count: 2 });

  it('returns a handle before a marker or circle body', () => {
    const hit = resolveMapHit({
      uv: { u: 0.5, v: 0.5 },
      map: MAP,
      width,
      height,
      utilities: [circle, wall],
      deaths: [death],
      clusters: [cluster],
      allowMarkers: true,
    });
    expect(hit).toEqual({ kind: 'handle', utilityId: 2, handle: 'a' });
  });

  it('returns a marker before a circle body', () => {
    const hit = resolveMapHit({
      // 20 px right and 20 px down from the circle center: outside the
      // handle tolerance, inside the circle body, on top of a death cross.
      uv: pxToUv(505, 520, width, height),
      map: MAP,
      width,
      height,
      utilities: [circle],
      deaths: [makeDeath({ x: -200, y: 50 })],
      clusters: [],
      allowMarkers: true,
    });
    expect(hit?.kind).toBe('death');
  });

  it('returns the circle body when no handle or marker is under the pointer', () => {
    const hit = resolveMapHit({
      uv: pxToUv(540, 500, width, height),
      map: MAP,
      width,
      height,
      utilities: [circle],
      deaths: [],
      clusters: [],
      allowMarkers: true,
    });
    expect(hit).toEqual({ kind: 'circle', utilityId: 1 });
  });

  it('skips markers when allowMarkers is false but still hits handles', () => {
    const shifted = resolveMapHit({
      uv: { u: 0.5, v: 0.5 },
      map: MAP,
      width,
      height,
      utilities: [],
      deaths: [death],
      clusters: [cluster],
      allowMarkers: false,
    });
    expect(shifted).toBeNull();
    const handle = resolveMapHit({
      uv: { u: 0.5, v: 0.5 },
      map: MAP,
      width,
      height,
      utilities: [circle],
      deaths: [death],
      clusters: [cluster],
      allowMarkers: false,
    });
    expect(handle).toEqual({ kind: 'handle', utilityId: 1, handle: 'center' });
  });

  it('returns null on empty space', () => {
    const hit = resolveMapHit({
      uv: { u: 0.05, v: 0.05 },
      map: MAP,
      width,
      height,
      utilities: [circle],
      deaths: [death],
      clusters: [cluster],
      allowMarkers: true,
    });
    expect(hit).toBeNull();
  });
});
