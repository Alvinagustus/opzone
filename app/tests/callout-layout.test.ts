import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  boxesOverlap,
  CALLOUT_COLLISION_PADDING_PX,
  CALLOUT_MARGIN_PX,
  conciseLabel,
  layoutCallouts,
  type CalloutBox,
  type CalloutLabelPlacement,
  type CalloutLayoutResult,
} from '../src/canvas/callout-layout';
import { drawFrame } from '../src/canvas/draw';
import type { Callout, MapMeta, MapsFile } from '../src/types';
import { makeMapMeta } from './fixtures/records';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

/** Deterministic monospace-ish text metric: 6.2 px per character. */
function measure(text: string): number {
  return text.length * 6.2;
}

function callout(name: string, region: string, u: number, v: number): Callout {
  return { name, region, u, v, x: 0, y: 0 };
}

function expectInsideMargins(
  labels: readonly CalloutLabelPlacement[],
  width: number,
  height: number,
  margin = CALLOUT_MARGIN_PX,
): void {
  for (const item of labels) {
    expect(item.box.left).toBeGreaterThanOrEqual(margin);
    expect(item.box.top).toBeGreaterThanOrEqual(margin);
    expect(item.box.right).toBeLessThanOrEqual(width - margin);
    expect(item.box.bottom).toBeLessThanOrEqual(height - margin);
  }
}

function expectNoCollisions(labels: readonly CalloutLabelPlacement[]): void {
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      expect(
        boxesOverlap(labels[i].box, labels[j].box, CALLOUT_COLLISION_PADDING_PX),
        `${labels[i].label} vs ${labels[j].label}`,
      ).toBe(false);
    }
  }
}

describe('conciseLabel', () => {
  it('strips a trailing parenthetical suffix', () => {
    expect(conciseLabel('Spawn (Attacker Side)')).toBe('Spawn');
    expect(conciseLabel('Market (Mid)')).toBe('Market');
    expect(conciseLabel('Spawn (Defender Side)')).toBe('Spawn');
  });

  it('returns null when there is no distinct short form', () => {
    expect(conciseLabel('Spawn')).toBeNull();
    expect(conciseLabel('')).toBeNull();
    expect(conciseLabel(' (Mid)')).toBeNull();
  });
});

describe('boxesOverlap', () => {
  const base: CalloutBox = { left: 10, top: 10, right: 50, bottom: 22 };

  it('detects overlap within padding and allows exact padding gaps', () => {
    expect(boxesOverlap(base, { left: 40, top: 10, right: 80, bottom: 22 }, 4)).toBe(true);
    expect(boxesOverlap(base, { left: 54, top: 10, right: 80, bottom: 22 }, 4)).toBe(false);
    expect(boxesOverlap(base, { left: 10, top: 25, right: 50, bottom: 37 }, 4)).toBe(true);
    expect(boxesOverlap(base, { left: 10, top: 26, right: 50, bottom: 38 }, 4)).toBe(false);
  });
});

describe('layoutCallouts edge clamping', () => {
  it('clamps a long right-edge label inside the 8px margins at width 390', () => {
    const callouts = [callout('Spawn', 'Attacker Side', 0.98, 0.5)];
    const result = layoutCallouts({ callouts, width: 390, height: 390, measureText: measure });
    expect(result.labels).toHaveLength(1);
    const label = result.labels[0];
    expect(label.box.right).toBeLessThanOrEqual(390 - CALLOUT_MARGIN_PX);
    expect(label.box.left).toBeGreaterThanOrEqual(CALLOUT_MARGIN_PX);
    expect(label.box.right).toBeGreaterThan(label.dotX - 40);
    expectInsideMargins(result.labels, 390, 390);
  });

  it('clamps a long right-edge label inside the 8px margins at width 1440', () => {
    const callouts = [callout('Spawn', 'Attacker Side', 0.995, 0.5)];
    const result = layoutCallouts({ callouts, width: 1440, height: 1440, measureText: measure });
    expect(result.labels).toHaveLength(1);
    expectInsideMargins(result.labels, 1440, 1440);
    expect(result.labels[0].box.right).toBeLessThanOrEqual(1440 - CALLOUT_MARGIN_PX);
  });

  it('clamps labels near all four edges', () => {
    const callouts = [
      callout('TopLeft', '', 0, 0),
      callout('TopRight', 'Attacker Side', 1, 0),
      callout('BottomLeft', 'Mid', 0, 1),
      callout('BottomRight', 'Defender Side', 1, 1),
    ];
    for (const size of [390, 1440]) {
      const result = layoutCallouts({
        callouts,
        width: size,
        height: size,
        measureText: measure,
      });
      expect(result.labels).toHaveLength(4);
      expectInsideMargins(result.labels, size, size);
      expectNoCollisions(result.labels);
    }
  });
});

describe('layoutCallouts collision handling', () => {
  it('never overlaps Market (Mid) and Bottom (Mid) at 390 and 1440', () => {
    const callouts = [
      callout('Market', 'Mid', 0.298, 0.497),
      callout('Bottom', 'Mid', 0.397, 0.495),
    ];
    for (const size of [390, 1440]) {
      const result = layoutCallouts({
        callouts,
        width: size,
        height: size,
        measureText: measure,
      });
      expect(result.labels.length).toBeGreaterThanOrEqual(1);
      expectNoCollisions(result.labels);
      expectInsideMargins(result.labels, size, size);
      expect(result.dots).toHaveLength(2);
    }
  });

  it('strips the redundant suffix when two labels collide', () => {
    const callouts = [
      callout('Spawn', 'Defender Side', 0.5, 0.5),
      callout('Spawn', 'Defender Side', 0.5, 0.5),
    ];
    const result = layoutCallouts({ callouts, width: 390, height: 390, measureText: measure });
    expect(result.labels).toHaveLength(2);
    expect(result.labels[0].label).toBe('Spawn (Defender Side)');
    expect(result.labels[1].label).toBe('Spawn');
    expectNoCollisions(result.labels);
  });

  it('uses an alternate offset before dropping a label with no concise form', () => {
    const callouts = [callout('Cave', 'B', 0.5, 0.5), callout('Pool', 'B', 0.5, 0.5)];
    const result = layoutCallouts({ callouts, width: 390, height: 390, measureText: measure });
    expect(result.labels).toHaveLength(2);
    expect(result.labels[1].label).toBe('Pool');
    expect({ x: result.labels[1].textX, y: result.labels[1].textY }).not.toEqual({
      x: result.labels[0].textX,
      y: result.labels[0].textY,
    });
    expectNoCollisions(result.labels);
    expectInsideMargins(result.labels, 390, 390);
  });

  it('skips a label when every offset collides but still emits its dot', () => {
    const callouts: Callout[] = [];
    for (let i = 0; i < 8; i++) {
      callouts.push(callout('Stack', '', 0.5, 0.5));
    }
    const result = layoutCallouts({ callouts, width: 390, height: 390, measureText: measure });
    expect(result.dots).toHaveLength(8);
    expect(result.labels.length).toBeGreaterThanOrEqual(1);
    expect(result.labels.length).toBeLessThan(8);
    expectNoCollisions(result.labels);
    expectInsideMargins(result.labels, 390, 390);
  });

  it('is deterministic across repeated runs', () => {
    const callouts = [
      callout('Market', 'Mid', 0.298, 0.497),
      callout('Bottom', 'Mid', 0.397, 0.495),
      callout('Spawn', 'Attacker Side', 0.98, 0.5),
    ];
    const first = layoutCallouts({ callouts, width: 390, height: 390, measureText: measure });
    const second = layoutCallouts({ callouts, width: 390, height: 390, measureText: measure });
    expect(second).toEqual(first);
  });

  it('shortens or skips labels wider than the available width instead of clipping', () => {
    const callouts = [callout('Extremely Long Callout Name Indeed', 'Long Region', 0.5, 0.5)];
    const result = layoutCallouts({ callouts, width: 120, height: 120, measureText: measure });
    expect(result.dots).toHaveLength(1);
    for (const item of result.labels) {
      expect(item.box.left).toBeGreaterThanOrEqual(CALLOUT_MARGIN_PX);
      expect(item.box.right).toBeLessThanOrEqual(120 - CALLOUT_MARGIN_PX);
      expect(measure(item.label)).toBeLessThanOrEqual(120 - 2 * CALLOUT_MARGIN_PX);
    }
  });
});

interface RecordedText {
  text: string;
  x: number;
  y: number;
}

function fakeContext() {
  const strokes: RecordedText[] = [];
  const fills: RecordedText[] = [];
  let arcs = 0;
  const context = {
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    fill: () => {},
    drawImage: () => {},
    arc: () => {
      arcs += 1;
    },
    ellipse: () => {},
    save: () => {},
    restore: () => {},
    measureText: (text: string) => ({ width: measure(text) }),
    strokeText: (text: string, x: number, y: number) => {
      strokes.push({ text, x, y });
    },
    fillText: (text: string, x: number, y: number) => {
      fills.push({ text, x, y });
    },
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
  };
  return {
    context: context as unknown as CanvasRenderingContext2D,
    strokes,
    fills,
    arcCount: () => arcs,
  };
}

function calloutMap(callouts: Callout[]): MapMeta {
  return makeMapMeta({ callouts });
}

describe('drawCallouts integration through drawFrame', () => {
  it('draws every callout dot and only the accepted labels', () => {
    const callouts = [
      callout('Market', 'Mid', 0.298, 0.497),
      callout('Bottom', 'Mid', 0.397, 0.495),
      callout('Spawn', 'Attacker Side', 0.98, 0.5),
    ];
    const fake = fakeContext();
    drawFrame(fake.context, 390, 390, {
      mapMeta: calloutMap(callouts),
      kills: [],
      deaths: [],
      clusters: [],
      utilities: [],
      blocked: [],
      selectedUtilityId: null,
      showCallouts: true,
      image: {} as CanvasImageSource,
      imageStatus: 'loaded',
      keyboardCursor: null,
    });
    const expected = layoutCallouts({
      callouts,
      width: 390,
      height: 390,
      measureText: measure,
    });
    expect(fake.fills.map((item) => item.text)).toEqual(
      expected.labels.map((item) => item.label),
    );
    expect(fake.strokes.map((item) => item.text)).toEqual(
      expected.labels.map((item) => item.label),
    );
    expect(fake.arcCount()).toBe(callouts.length);
    for (const item of expected.labels) {
      expect(item.box.right).toBeLessThanOrEqual(390 - CALLOUT_MARGIN_PX);
    }
  });

  it('draws nothing for callouts when showCallouts is false', () => {
    const fake = fakeContext();
    drawFrame(fake.context, 390, 390, {
      mapMeta: calloutMap([callout('Market', 'Mid', 0.5, 0.5)]),
      kills: [],
      deaths: [],
      clusters: [],
      utilities: [],
      blocked: [],
      selectedUtilityId: null,
      showCallouts: false,
      image: {} as CanvasImageSource,
      imageStatus: 'loaded',
      keyboardCursor: null,
    });
    expect(fake.fills).toHaveLength(0);
    expect(fake.strokes).toHaveLength(0);
    expect(fake.arcCount()).toBe(0);
  });
});

describe('layoutCallouts dots', () => {
  it('emits a dot for every callout in input order', () => {
    const callouts = [
      callout('A', 'A', 0.1, 0.2),
      callout('B', 'B', 0.5, 0.5),
      callout('C', 'C', 0.9, 0.8),
    ];
    const result: CalloutLayoutResult = layoutCallouts({
      callouts,
      width: 400,
      height: 300,
      measureText: measure,
    });
    expect(result.dots).toEqual([
      { x: 40, y: 60 },
      { x: 200, y: 150 },
      { x: 360, y: 240 },
    ]);
  });
});

describe('layoutCallouts on the committed Pearl callouts', () => {
  const mapsFile = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'app', 'public', 'data', 'maps.json'), 'utf-8'),
  ) as MapsFile;
  const pearl = mapsFile.maps.find((item) => item.key === 'pearl') as MapMeta;

  it('keeps every accepted label inside the margins and never overlaps at 390 and 1440', () => {
    expect(pearl.callouts.length).toBe(26);
    for (const size of [390, 1440]) {
      const result = layoutCallouts({
        callouts: pearl.callouts,
        width: size,
        height: size,
        measureText: measure,
      });
      expect(result.dots).toHaveLength(pearl.callouts.length);
      expect(result.labels.length).toBeGreaterThanOrEqual(20);
      expectNoCollisions(result.labels);
      expectInsideMargins(result.labels, size, size);
      const attackerSpawn = result.labels.find((item) => item.label.startsWith('Spawn (Attacker Side)'))
        ?? result.labels.find((item) => item.label === 'Spawn');
      expect(attackerSpawn).toBeDefined();
    }
  });
});