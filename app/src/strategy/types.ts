import type { UvPoint } from '../types';

export type StrategyTool =
  | 'utility'
  | 'select'
  | 'draw'
  | 'arrow'
  | 'note'
  | 'agent'
  | 'spike'
  | 'erase';

export type StrategyTeam = 'ally' | 'enemy';

export type StrategyWeight = 2 | 4 | 7;

export const STRATEGY_COLORS = [
  { id: 'white', label: 'White', hex: '#f8fafc' },
  { id: 'red', label: 'Red', hex: '#ef4444' },
  { id: 'cyan', label: 'Blue', hex: '#38bdf8' },
  { id: 'green', label: 'Green', hex: '#22c55e' },
  { id: 'purple', label: 'Purple', hex: '#a855f7' },
  { id: 'amber', label: 'Amber', hex: '#f59e0b' },
] as const;

export const AGENT_ROLES = ['OP', 'ENT', 'SMK', 'INI', 'SEN'] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

export interface DrawItem {
  id: number;
  kind: 'draw';
  color: string;
  weight: StrategyWeight;
  dashed: boolean;
  points: UvPoint[];
}

export interface ArrowItem {
  id: number;
  kind: 'arrow';
  color: string;
  weight: StrategyWeight;
  dashed: boolean;
  from: UvPoint;
  to: UvPoint;
}

export interface NoteItem {
  id: number;
  kind: 'note';
  color: string;
  pos: UvPoint;
  text: string;
}

export interface AgentItem {
  id: number;
  kind: 'agent';
  team: StrategyTeam;
  role: string;
  pos: UvPoint;
}

export interface SpikeItem {
  id: number;
  kind: 'spike';
  pos: UvPoint;
}

export type StrategyItem = DrawItem | ArrowItem | NoteItem | AgentItem | SpikeItem;

export interface StrategyStep {
  id: number;
  name: string;
  clock: string;
  items: StrategyItem[];
}

export interface StrategyPlan {
  version: 1;
  mapKey: string;
  activeStepIndex: number;
  steps: StrategyStep[];
}

const DEFAULT_CLOCKS = ['1:35', '1:10', '0:42', '0:25', '0:12'];
const DEFAULT_NAMES = ['Default', 'Mid control', 'Execute', 'Post-plant', 'Retake'];
const STORAGE_PREFIX = 'opzone:strat:v1:';
export const MAX_STEPS = 8;
export const MAX_SPIKES = 1;
export const MAX_AGENTS_PER_TEAM = 5;

export function countTeamAgents(items: readonly StrategyItem[], team: StrategyTeam): number {
  let count = 0;
  for (const item of items) {
    if (item.kind === 'agent' && item.team === team) {
      count += 1;
    }
  }
  return count;
}

function clamp01(value: number): number {
  return Math.min(0.99, Math.max(0.01, value));
}

export function clampUv(point: UvPoint): UvPoint {
  return { u: clamp01(point.u), v: clamp01(point.v) };
}

export function cloneItem(item: StrategyItem): StrategyItem {
  if (item.kind === 'draw') {
    return { ...item, points: item.points.map((p) => ({ u: p.u, v: p.v })) };
  }
  if (item.kind === 'arrow') {
    return {
      ...item,
      from: { u: item.from.u, v: item.from.v },
      to: { u: item.to.u, v: item.to.v },
    };
  }
  return { ...item, pos: { u: item.pos.u, v: item.pos.v } };
}

export function cloneStep(step: StrategyStep): StrategyStep {
  return {
    id: step.id,
    name: step.name,
    clock: step.clock,
    items: step.items.map(cloneItem),
  };
}

export function clonePlan(plan: StrategyPlan): StrategyPlan {
  return {
    version: 1,
    mapKey: plan.mapKey,
    activeStepIndex: plan.activeStepIndex,
    steps: plan.steps.map(cloneStep),
  };
}

export function createEmptyPlan(mapKey: string): StrategyPlan {
  return {
    version: 1,
    mapKey,
    activeStepIndex: 0,
    steps: [
      {
        id: 1,
        name: DEFAULT_NAMES[0],
        clock: DEFAULT_CLOCKS[0],
        items: [],
      },
    ],
  };
}

export function activeStep(plan: StrategyPlan): StrategyStep {
  const index = Math.min(Math.max(0, plan.activeStepIndex), plan.steps.length - 1);
  return plan.steps[index];
}

export function nextItemId(plan: StrategyPlan): number {
  let maxId = 0;
  for (const step of plan.steps) {
    for (const item of step.items) {
      if (item.id > maxId) {
        maxId = item.id;
      }
    }
  }
  return maxId + 1;
}

export function nextStepId(plan: StrategyPlan): number {
  let maxId = 0;
  for (const step of plan.steps) {
    if (step.id > maxId) {
      maxId = step.id;
    }
  }
  return maxId + 1;
}

/**
 * Append a new step by duplicating the current step's pieces so moving
 * agents and utility between steps animates cleanly on Play.
 */
export function addStrategyStep(plan: StrategyPlan): StrategyPlan {
  if (plan.steps.length >= MAX_STEPS) {
    return plan;
  }
  const source = activeStep(plan);
  const index = plan.steps.length;
  const newStep: StrategyStep = {
    id: nextStepId(plan),
    name: DEFAULT_NAMES[index] ?? `Step ${index + 1}`,
    clock: DEFAULT_CLOCKS[index] ?? '0:15',
    items: source.items.map(cloneItem),
  };
  return {
    ...plan,
    activeStepIndex: index,
    steps: [...plan.steps, newStep],
  };
}

export function deleteStrategyStep(plan: StrategyPlan, index: number): StrategyPlan {
  if (plan.steps.length <= 1) {
    return createEmptyPlan(plan.mapKey);
  }
  const steps = plan.steps.filter((_, i) => i !== index);
  const activeStepIndex = Math.min(plan.activeStepIndex, steps.length - 1);
  return {
    ...plan,
    activeStepIndex: Math.max(0, activeStepIndex),
    steps,
  };
}

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitTestStrategyItem(
  items: readonly StrategyItem[],
  uv: UvPoint,
  width: number,
  height: number,
): StrategyItem | null {
  const px = uv.u * width;
  const py = uv.v * height;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === 'agent') {
      if (Math.hypot(px - item.pos.u * width, py - item.pos.v * height) <= 18) {
        return item;
      }
    } else if (item.kind === 'spike') {
      if (Math.hypot(px - item.pos.u * width, py - item.pos.v * height) <= 16) {
        return item;
      }
    } else if (item.kind === 'note') {
      const nx = item.pos.u * width;
      const ny = item.pos.v * height;
      const halfW = Math.max(24, item.text.length * 4.2 + 10);
      if (Math.abs(px - nx) <= halfW && Math.abs(py - ny) <= 16) {
        return item;
      }
    } else if (item.kind === 'arrow') {
      const d = distToSegment(
        px,
        py,
        item.from.u * width,
        item.from.v * height,
        item.to.u * width,
        item.to.v * height,
      );
      if (d <= 12) {
        return item;
      }
    } else if (item.kind === 'draw') {
      for (let j = 1; j < item.points.length; j++) {
        const a = item.points[j - 1];
        const b = item.points[j];
        if (distToSegment(px, py, a.u * width, a.v * height, b.u * width, b.v * height) <= 10) {
          return item;
        }
      }
    }
  }
  return null;
}

export function moveStrategyItem(item: StrategyItem, du: number, dv: number): StrategyItem {
  if (item.kind === 'draw') {
    return {
      ...item,
      points: item.points.map((p) => clampUv({ u: p.u + du, v: p.v + dv })),
    };
  }
  if (item.kind === 'arrow') {
    return {
      ...item,
      from: clampUv({ u: item.from.u + du, v: item.from.v + dv }),
      to: clampUv({ u: item.to.u + du, v: item.to.v + dv }),
    };
  }
  return {
    ...item,
    pos: clampUv({ u: item.pos.u + du, v: item.pos.v + dv }),
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpUv(a: UvPoint, b: UvPoint, t: number): UvPoint {
  return { u: lerp(a.u, b.u, t), v: lerp(a.v, b.v, t) };
}

/**
 * Interpolate pieces sharing the same ID between two steps so Play smoothly
 * animates agents, Spike, and notes moving across the round.
 */
export function interpolateStepItems(
  fromItems: readonly StrategyItem[],
  toItems: readonly StrategyItem[],
  t: number,
): StrategyItem[] {
  const clamped = Math.max(0, Math.min(1, t));
  const fromById = new Map<number, StrategyItem>();
  for (const item of fromItems) {
    fromById.set(item.id, item);
  }
  const result: StrategyItem[] = [];
  for (const target of toItems) {
    const start = fromById.get(target.id);
    if (!start || start.kind !== target.kind) {
      if (clamped >= 0.35) {
        result.push(target);
      }
      continue;
    }
    if (target.kind === 'agent' && start.kind === 'agent') {
      result.push({ ...target, pos: lerpUv(start.pos, target.pos, clamped) });
    } else if (target.kind === 'spike' && start.kind === 'spike') {
      result.push({ ...target, pos: lerpUv(start.pos, target.pos, clamped) });
    } else if (target.kind === 'note' && start.kind === 'note') {
      result.push({ ...target, pos: lerpUv(start.pos, target.pos, clamped) });
    } else if (target.kind === 'arrow' && start.kind === 'arrow') {
      result.push({
        ...target,
        from: lerpUv(start.from, target.from, clamped),
        to: lerpUv(start.to, target.to, clamped),
      });
    } else {
      result.push(target);
    }
  }
  return result;
}

function isUv(value: unknown): value is UvPoint {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.u === 'number' &&
    Number.isFinite(record.u) &&
    typeof record.v === 'number' &&
    Number.isFinite(record.v)
  );
}

function isStrategyWeight(value: unknown): value is StrategyWeight {
  return value === 2 || value === 4 || value === 7;
}

function parseItem(raw: unknown): StrategyItem | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'number' || !Number.isInteger(record.id) || record.id < 1) {
    return null;
  }
  switch (record.kind) {
    case 'draw':
      if (
        typeof record.color === 'string' &&
        isStrategyWeight(record.weight) &&
        typeof record.dashed === 'boolean' &&
        Array.isArray(record.points) &&
        record.points.length >= 2 &&
        record.points.every(isUv)
      ) {
        return {
          id: record.id,
          kind: 'draw',
          color: record.color,
          weight: record.weight,
          dashed: record.dashed,
          points: record.points.map((p) => clampUv({ u: p.u, v: p.v })),
        };
      }
      return null;
    case 'arrow':
      if (
        typeof record.color === 'string' &&
        isStrategyWeight(record.weight) &&
        typeof record.dashed === 'boolean' &&
        isUv(record.from) &&
        isUv(record.to)
      ) {
        return {
          id: record.id,
          kind: 'arrow',
          color: record.color,
          weight: record.weight,
          dashed: record.dashed,
          from: clampUv(record.from),
          to: clampUv(record.to),
        };
      }
      return null;
    case 'note':
      if (
        typeof record.color === 'string' &&
        isUv(record.pos) &&
        typeof record.text === 'string' &&
        record.text.trim().length > 0
      ) {
        return {
          id: record.id,
          kind: 'note',
          color: record.color,
          pos: clampUv(record.pos),
          text: record.text.slice(0, 60),
        };
      }
      return null;
    case 'agent':
      if (
        (record.team === 'ally' || record.team === 'enemy') &&
        typeof record.role === 'string' &&
        isUv(record.pos)
      ) {
        return {
          id: record.id,
          kind: 'agent',
          team: record.team,
          role: record.role.slice(0, 6),
          pos: clampUv(record.pos),
        };
      }
      return null;
    case 'spike':
      if (isUv(record.pos)) {
        return {
          id: record.id,
          kind: 'spike',
          pos: clampUv(record.pos),
        };
      }
      return null;
    default:
      return null;
  }
}

export function serializeStrategyPlan(plan: StrategyPlan): string {
  return JSON.stringify(plan, null, 2);
}

export function parseStrategyPlan(json: string, fallbackMapKey: string): StrategyPlan | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.steps) || record.steps.length === 0) {
    return null;
  }
  const steps: StrategyStep[] = [];
  for (const rawStep of record.steps.slice(0, MAX_STEPS)) {
    if (typeof rawStep !== 'object' || rawStep === null) {
      return null;
    }
    const stepRecord = rawStep as Record<string, unknown>;
    if (
      typeof stepRecord.id !== 'number' ||
      typeof stepRecord.name !== 'string' ||
      typeof stepRecord.clock !== 'string' ||
      !Array.isArray(stepRecord.items)
    ) {
      return null;
    }
    const items: StrategyItem[] = [];
    let spikeCount = 0;
    let allyCount = 0;
    let enemyCount = 0;
    for (const rawItem of stepRecord.items) {
      const item = parseItem(rawItem);
      if (!item) {
        continue;
      }
      if (item.kind === 'spike') {
        if (spikeCount >= MAX_SPIKES) continue;
        spikeCount += 1;
      } else if (item.kind === 'agent') {
        if (item.team === 'ally') {
          if (allyCount >= MAX_AGENTS_PER_TEAM) continue;
          allyCount += 1;
        } else {
          if (enemyCount >= MAX_AGENTS_PER_TEAM) continue;
          enemyCount += 1;
        }
      }
      items.push(item);
    }
    steps.push({
      id: stepRecord.id,
      name: stepRecord.name.slice(0, 28) || 'Step',
      clock: stepRecord.clock.slice(0, 10) || '0:00',
      items,
    });
  }
  const mapKey =
    typeof record.mapKey === 'string' && record.mapKey.length > 0
      ? record.mapKey
      : fallbackMapKey;
  const rawIndex = typeof record.activeStepIndex === 'number' ? record.activeStepIndex : 0;
  return {
    version: 1,
    mapKey,
    activeStepIndex: Math.min(Math.max(0, Math.floor(rawIndex)), steps.length - 1),
    steps,
  };
}

export function loadPlanFromStorage(mapKey: string): StrategyPlan {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${mapKey}`);
    if (raw) {
      const parsed = parseStrategyPlan(raw, mapKey);
      if (parsed) {
        return { ...parsed, mapKey };
      }
    }
  } catch {
    // Ignore storage access errors (private browsing, quota, SSR).
  }
  return createEmptyPlan(mapKey);
}

export function savePlanToStorage(plan: StrategyPlan): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${plan.mapKey}`, serializeStrategyPlan(plan));
  } catch {
    // Ignore storage write errors.
  }
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}