import { describe, expect, it } from 'vitest';
import {
  activeStep,
  addStrategyStep,
  createEmptyPlan,
  deleteStrategyStep,
  hitTestStrategyItem,
  interpolateStepItems,
  moveStrategyItem,
  nextItemId,
  parseStrategyPlan,
  serializeStrategyPlan,
  type AgentItem,
  type ArrowItem,
  type StrategyItem,
} from '../src/strategy/types';

describe('strategy plan steps', () => {
  it('starts with one default step and duplicates items when adding a step', () => {
    const plan = createEmptyPlan('pearl');
    expect(plan.steps).toHaveLength(1);
    const agent: AgentItem = { id: 1, kind: 'agent', team: 'ally', role: 'OP', pos: { u: 0.3, v: 0.4 } };
    plan.steps[0].items.push(agent);

    const next = addStrategyStep(plan);
    expect(next.steps).toHaveLength(2);
    expect(next.activeStepIndex).toBe(1);
    expect(activeStep(next).items).toHaveLength(1);
    expect(nextItemId(next)).toBe(2);

    // Mutating step 2 must not mutate step 1.
    (next.steps[1].items[0] as AgentItem).pos.u = 0.8;
    expect((next.steps[0].items[0] as AgentItem).pos.u).toBe(0.3);
  });

  it('caps steps at 8 and deletes safely back to 1 empty step', () => {
    let plan = createEmptyPlan('ascent');
    for (let i = 0; i < 12; i++) {
      plan = addStrategyStep(plan);
    }
    expect(plan.steps).toHaveLength(8);

    const reduced = deleteStrategyStep(plan, 7);
    expect(reduced.steps).toHaveLength(7);

    let single = createEmptyPlan('haven');
    single.steps[0].items.push({ id: 1, kind: 'spike', pos: { u: 0.5, v: 0.5 } });
    const reset = deleteStrategyStep(single, 0);
    expect(reset.steps).toHaveLength(1);
    expect(reset.steps[0].items).toHaveLength(0);
  });
});

describe('strategy hit-test, move, and interpolation', () => {
  it('hits agents, spikes, notes, arrows, and freehand strokes cleanly', () => {
    const items: StrategyItem[] = [
      { id: 1, kind: 'agent', team: 'ally', role: 'SMK', pos: { u: 0.2, v: 0.2 } },
      { id: 2, kind: 'spike', pos: { u: 0.5, v: 0.5 } },
      { id: 3, kind: 'note', color: '#f8fafc', pos: { u: 0.7, v: 0.2 }, text: 'Fake B' },
      {
        id: 4,
        kind: 'arrow',
        color: '#ef4444',
        weight: 4,
        dashed: false,
        from: { u: 0.2, v: 0.8 },
        to: { u: 0.8, v: 0.8 },
      },
      {
        id: 5,
        kind: 'draw',
        color: '#38bdf8',
        weight: 4,
        dashed: true,
        points: [
          { u: 0.1, v: 0.4 },
          { u: 0.1, v: 0.6 },
        ],
      },
    ];
    expect(hitTestStrategyItem(items, { u: 0.2, v: 0.2 }, 600, 600)?.id).toBe(1);
    expect(hitTestStrategyItem(items, { u: 0.5, v: 0.5 }, 600, 600)?.id).toBe(2);
    expect(hitTestStrategyItem(items, { u: 0.7, v: 0.2 }, 600, 600)?.id).toBe(3);
    expect(hitTestStrategyItem(items, { u: 0.5, v: 0.8 }, 600, 600)?.id).toBe(4);
    expect(hitTestStrategyItem(items, { u: 0.1, v: 0.5 }, 600, 600)?.id).toBe(5);
    expect(hitTestStrategyItem(items, { u: 0.95, v: 0.95 }, 600, 600)).toBeNull();
  });

  it('clamps moved items inside normalized map bounds', () => {
    const arrow: ArrowItem = {
      id: 1,
      kind: 'arrow',
      color: '#38bdf8',
      weight: 4,
      dashed: false,
      from: { u: 0.9, v: 0.9 },
      to: { u: 0.95, v: 0.95 },
    };
    const moved = moveStrategyItem(arrow, 0.5, 0.5) as ArrowItem;
    expect(moved.to.u).toBe(0.99);
    expect(moved.to.v).toBe(0.99);
  });

  it('interpolates agent positions smoothly between steps', () => {
    const start: StrategyItem[] = [
      { id: 1, kind: 'agent', team: 'ally', role: 'ENT', pos: { u: 0.2, v: 0.4 } },
    ];
    const end: StrategyItem[] = [
      { id: 1, kind: 'agent', team: 'ally', role: 'ENT', pos: { u: 0.6, v: 0.8 } },
    ];
    const mid = interpolateStepItems(start, end, 0.5)[0] as AgentItem;
    expect(mid.pos.u).toBeCloseTo(0.4, 5);
    expect(mid.pos.v).toBeCloseTo(0.6, 5);
  });
});

describe('strategy JSON serialization', () => {
  it('round-trips a valid plan and rejects malformed payloads', () => {
    let plan = createEmptyPlan('pearl');
    plan.steps[0].items.push(
      { id: 1, kind: 'agent', team: 'enemy', role: 'OP', pos: { u: 0.4, v: 0.3 } },
      { id: 2, kind: 'note', color: '#f59e0b', pos: { u: 0.5, v: 0.5 }, text: 'Smoke ct' },
    );
    plan = addStrategyStep(plan);
    const json = serializeStrategyPlan(plan);
    const parsed = parseStrategyPlan(json, 'fallback');
    expect(parsed).not.toBeNull();
    expect(parsed?.mapKey).toBe('pearl');
    expect(parsed?.steps).toHaveLength(2);
    expect(parsed?.steps[0].items).toHaveLength(2);

    expect(parseStrategyPlan('{not json', 'pearl')).toBeNull();
    expect(parseStrategyPlan('{"version": 2, "steps": []}', 'pearl')).toBeNull();
  });

  it('enforces VALORANT caps of 1 Spike and 5 agents per team on import', () => {
    const plan = createEmptyPlan('haven');
    for (let i = 1; i <= 7; i++) {
      plan.steps[0].items.push({
        id: i,
        kind: 'agent',
        team: 'ally',
        role: 'OP',
        pos: { u: 0.2 + i * 0.05, v: 0.3 },
      });
    }
    for (let i = 8; i <= 14; i++) {
      plan.steps[0].items.push({
        id: i,
        kind: 'agent',
        team: 'enemy',
        role: 'ENT',
        pos: { u: 0.2 + (i - 7) * 0.05, v: 0.7 },
      });
    }
    plan.steps[0].items.push(
      { id: 15, kind: 'spike', pos: { u: 0.4, v: 0.5 } },
      { id: 16, kind: 'spike', pos: { u: 0.6, v: 0.5 } },
    );
    const parsed = parseStrategyPlan(serializeStrategyPlan(plan), 'haven');
    expect(parsed).not.toBeNull();
    const items = parsed!.steps[0].items;
    expect(items.filter((x) => x.kind === 'spike')).toHaveLength(1);
    expect(items.filter((x) => x.kind === 'agent' && x.team === 'ally')).toHaveLength(5);
    expect(items.filter((x) => x.kind === 'agent' && x.team === 'enemy')).toHaveLength(5);
  });
});