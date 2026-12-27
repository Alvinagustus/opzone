import type { UvPoint } from '../types';
import {
  AGENT_ROLES,
  MAX_AGENTS_PER_TEAM,
  STRATEGY_COLORS,
  countTeamAgents,
  activeStep,
  addStrategyStep,
  clampUv,
  clonePlan,
  createEmptyPlan,
  deleteStrategyStep,
  hitTestStrategyItem,
  interpolateStepItems,
  loadPlanFromStorage,
  moveStrategyItem,
  nextItemId,
  parseStrategyPlan,
  savePlanToStorage,
  serializeStrategyPlan,
  type StrategyItem,
  type StrategyPlan,
  type StrategyTeam,
  type StrategyTool,
  type StrategyWeight,
} from './types';

export type WorkspaceMode = 'sightlines' | 'strategy';

export interface StrategyRenderSnapshot {
  mode: WorkspaceMode;
  showSightlinesOverlay: boolean;
  items: readonly StrategyItem[];
  draft: StrategyItem | null;
  selectedId: number | null;
  tool: StrategyTool;
  isPlaying: boolean;
}

export interface StrategyOptions {
  tool: StrategyTool;
  color: string;
  weight: StrategyWeight;
  dashed: boolean;
  team: StrategyTeam;
  role: string;
}

const MAX_HISTORY = 40;
const PLAY_STEP_DURATION_MS = 1100;

export class StrategyController {
  private plan: StrategyPlan;
  private undoStack: StrategyPlan[] = [];
  private redoStack: StrategyPlan[] = [];
  private selectedId: number | null = null;
  private draft: StrategyItem | null = null;
  private dragStartUv: UvPoint | null = null;
  private dragBaseItem: StrategyItem | null = null;
  private dragSnapshotPushed = false;
  private playFrame = 0;
  private playItems: readonly StrategyItem[] | null = null;
  private mode: WorkspaceMode = 'sightlines';
  private showSightlinesOverlay = false;
  private options: StrategyOptions = {
    tool: 'utility',
    color: STRATEGY_COLORS[2].hex,
    weight: 4,
    dashed: false,
    team: 'ally',
    role: AGENT_ROLES[0],
  };

  private readonly onChange: () => void;
  private readonly onNotice: (msg: string) => void;

  constructor(mapKey: string, onChange: () => void, onNotice: (msg: string) => void) {
    this.plan = loadPlanFromStorage(mapKey);
    this.onChange = onChange;
    this.onNotice = onNotice;
  }

  getPlan(): StrategyPlan {
    return this.plan;
  }

  getOptions(): StrategyOptions {
    return this.options;
  }

  getTool(): StrategyTool {
    return this.options.tool;
  }

  getMode(): WorkspaceMode {
    return this.mode;
  }

  getShowSightlinesOverlay(): boolean {
    return this.showSightlinesOverlay;
  }

  setMode(mode: WorkspaceMode): void {
    if (this.mode === mode) {
      return;
    }
    this.stopPlay();
    this.draft = null;
    this.selectedId = null;
    this.mode = mode;
    if (mode === 'sightlines') {
      this.options = { ...this.options, tool: 'utility' };
    } else if (this.options.tool === 'utility') {
      this.options = { ...this.options, tool: 'arrow' };
    }
    this.onChange();
  }

  setShowSightlinesOverlay(show: boolean): void {
    this.showSightlinesOverlay = show;
    this.onChange();
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  isPlaying(): boolean {
    return this.playFrame !== 0;
  }

  snapshot(): StrategyRenderSnapshot {
    return {
      mode: this.mode,
      showSightlinesOverlay: this.showSightlinesOverlay,
      items: this.mode === 'strategy' ? (this.playItems ?? activeStep(this.plan).items) : [],
      draft: this.mode === 'strategy' ? this.draft : null,
      selectedId: this.mode === 'strategy' && !this.playItems ? this.selectedId : null,
      tool: this.mode === 'strategy' ? this.options.tool : 'utility',
      isPlaying: this.isPlaying(),
    };
  }

  setMap(mapKey: string): void {
    if (this.plan.mapKey === mapKey) {
      return;
    }
    this.stopPlay();
    this.draft = null;
    this.selectedId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.plan = loadPlanFromStorage(mapKey);
    this.onChange();
  }

  setTool(tool: StrategyTool): void {
    if (tool !== 'select') {
      this.selectedId = null;
    }
    this.draft = null;
    this.options = { ...this.options, tool };
    this.onChange();
  }

  setOption<K extends keyof StrategyOptions>(key: K, value: StrategyOptions[K]): void {
    this.options = { ...this.options, [key]: value };
    this.onChange();
  }

  private pushUndo(): void {
    this.undoStack.push(clonePlan(this.plan));
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  private persist(): void {
    savePlanToStorage(this.plan);
    this.onChange();
  }

  selectStep(index: number): void {
    this.stopPlay();
    const bounded = Math.min(Math.max(0, index), this.plan.steps.length - 1);
    if (bounded === this.plan.activeStepIndex) {
      return;
    }
    this.plan = { ...this.plan, activeStepIndex: bounded };
    this.selectedId = null;
    this.draft = null;
    this.persist();
  }

  addStep(): void {
    this.stopPlay();
    this.pushUndo();
    const next = addStrategyStep(this.plan);
    if (next === this.plan) {
      this.onNotice('Step limit reached (8 steps max).');
      return;
    }
    this.plan = next;
    this.selectedId = null;
    this.persist();
    this.onNotice(`Added step ${next.steps.length}: ${activeStep(next).name}.`);
  }

  deleteCurrentStep(): void {
    this.stopPlay();
    this.pushUndo();
    this.plan = deleteStrategyStep(this.plan, this.plan.activeStepIndex);
    this.selectedId = null;
    this.persist();
  }

  updateCurrentStepMeta(name: string, clock: string): void {
    const idx = this.plan.activeStepIndex;
    const step = this.plan.steps[idx];
    if (!step) {
      return;
    }
    const nextSteps = this.plan.steps.slice();
    nextSteps[idx] = {
      ...step,
      name: name.slice(0, 28) || 'Step',
      clock: clock.slice(0, 10) || '0:00',
    };
    this.plan = { ...this.plan, steps: nextSteps };
    this.persist();
  }

  clearCurrentStep(): void {
    this.stopPlay();
    if (activeStep(this.plan).items.length === 0) {
      return;
    }
    this.pushUndo();
    const idx = this.plan.activeStepIndex;
    const nextSteps = this.plan.steps.slice();
    nextSteps[idx] = { ...nextSteps[idx], items: [] };
    this.plan = { ...this.plan, steps: nextSteps };
    this.selectedId = null;
    this.persist();
    this.onNotice('Cleared strategy drawings on current step.');
  }

  undo(): void {
    this.stopPlay();
    const prev = this.undoStack.pop();
    if (!prev) {
      return;
    }
    this.redoStack.push(clonePlan(this.plan));
    this.plan = prev;
    this.selectedId = null;
    this.persist();
  }

  redo(): void {
    this.stopPlay();
    const next = this.redoStack.pop();
    if (!next) {
      return;
    }
    this.undoStack.push(clonePlan(this.plan));
    this.plan = next;
    this.selectedId = null;
    this.persist();
  }

  deleteSelected(): boolean {
    if (this.selectedId === null) {
      return false;
    }
    this.stopPlay();
    const idx = this.plan.activeStepIndex;
    const step = this.plan.steps[idx];
    const remaining = step.items.filter((item) => item.id !== this.selectedId);
    if (remaining.length === step.items.length) {
      return false;
    }
    this.pushUndo();
    const nextSteps = this.plan.steps.slice();
    nextSteps[idx] = { ...step, items: remaining };
    this.plan = { ...this.plan, steps: nextSteps };
    this.selectedId = null;
    this.persist();
    return true;
  }

  private addItem(item: StrategyItem): void {
    this.pushUndo();
    const idx = this.plan.activeStepIndex;
    const step = this.plan.steps[idx];
    const nextSteps = this.plan.steps.slice();
    nextSteps[idx] = { ...step, items: [...step.items, item] };
    this.plan = { ...this.plan, steps: nextSteps };
    this.persist();
  }

  handlePointerDown(uv: UvPoint, width: number, height: number): boolean {
    if (this.mode !== 'strategy' || this.options.tool === 'utility') {
      return false;
    }
    this.stopPlay();
    const clamped = clampUv(uv);
    const step = activeStep(this.plan);

    if (this.options.tool === 'erase') {
      const hit = hitTestStrategyItem(step.items, clamped, width, height);
      if (hit) {
        this.pushUndo();
        const idx = this.plan.activeStepIndex;
        const nextSteps = this.plan.steps.slice();
        nextSteps[idx] = {
          ...step,
          items: step.items.filter((item) => item.id !== hit.id),
        };
        this.plan = { ...this.plan, steps: nextSteps };
        if (this.selectedId === hit.id) {
          this.selectedId = null;
        }
        this.persist();
      }
      return true;
    }

    if (this.options.tool === 'select') {
      const hit = hitTestStrategyItem(step.items, clamped, width, height);
      this.selectedId = hit ? hit.id : null;
      this.dragStartUv = hit ? clamped : null;
      this.dragBaseItem = hit ? { ...hit } : null;
      this.dragSnapshotPushed = false;
      this.onChange();
      return true;
    }

    if (this.options.tool === 'note') {
      const text = window.prompt('Map note (short callout or instruction):', 'Hold angle');
      if (text && text.trim().length > 0) {
        const id = nextItemId(this.plan);
        this.addItem({
          id,
          kind: 'note',
          color: this.options.color,
          pos: clamped,
          text: text.trim().slice(0, 60),
        });
      }
      return true;
    }

    if (this.options.tool === 'agent') {
      const currentCount = countTeamAgents(step.items, this.options.team);
      if (currentCount >= MAX_AGENTS_PER_TEAM) {
        const label = this.options.team === 'ally' ? 'Ally' : 'Enemy';
        this.onNotice(`${label} team is full (${MAX_AGENTS_PER_TEAM}/${MAX_AGENTS_PER_TEAM}). Use Move (V) to reposition or Erase (E) to remove.`);
        return true;
      }
      const id = nextItemId(this.plan);
      this.addItem({
        id,
        kind: 'agent',
        team: this.options.team,
        role: this.options.role,
        pos: clamped,
      });
      return true;
    }

    if (this.options.tool === 'spike') {
      const existingSpike = step.items.find((item) => item.kind === 'spike');
      if (existingSpike) {
        this.pushUndo();
        const idx = this.plan.activeStepIndex;
        const nextSteps = this.plan.steps.slice();
        nextSteps[idx] = {
          ...step,
          items: step.items.map((item) =>
            item.id === existingSpike.id ? { ...existingSpike, pos: clamped } : item,
          ),
        };
        this.plan = { ...this.plan, steps: nextSteps };
        this.persist();
        this.onNotice('Spike moved (1 Spike per round).');
        return true;
      }
      const id = nextItemId(this.plan);
      this.addItem({ id, kind: 'spike', pos: clamped });
      return true;
    }

    if (this.options.tool === 'draw') {
      this.draft = {
        id: nextItemId(this.plan),
        kind: 'draw',
        color: this.options.color,
        weight: this.options.weight,
        dashed: this.options.dashed,
        points: [clamped],
      };
      this.onChange();
      return true;
    }

    if (this.options.tool === 'arrow') {
      this.draft = {
        id: nextItemId(this.plan),
        kind: 'arrow',
        color: this.options.color,
        weight: this.options.weight,
        dashed: this.options.dashed,
        from: clamped,
        to: clamped,
      };
      this.onChange();
      return true;
    }

    return true;
  }

  handlePointerMove(uv: UvPoint): boolean {
    if (this.mode !== 'strategy' || this.options.tool === 'utility') {
      return false;
    }
    const clamped = clampUv(uv);

    if (this.options.tool === 'select' && this.dragBaseItem && this.dragStartUv) {
      if (!this.dragSnapshotPushed) {
        this.pushUndo();
        this.dragSnapshotPushed = true;
      }
      const du = clamped.u - this.dragStartUv.u;
      const dv = clamped.v - this.dragStartUv.v;
      const moved = moveStrategyItem(this.dragBaseItem, du, dv);
      const idx = this.plan.activeStepIndex;
      const step = this.plan.steps[idx];
      const nextSteps = this.plan.steps.slice();
      nextSteps[idx] = {
        ...step,
        items: step.items.map((item) => (item.id === moved.id ? moved : item)),
      };
      this.plan = { ...this.plan, steps: nextSteps };
      this.onChange();
      return true;
    }

    if (!this.draft) {
      return false;
    }

    if (this.draft.kind === 'draw') {
      const last = this.draft.points[this.draft.points.length - 1];
      if (Math.hypot(clamped.u - last.u, clamped.v - last.v) >= 0.004) {
        this.draft = { ...this.draft, points: [...this.draft.points, clamped] };
        this.onChange();
      }
      return true;
    }

    if (this.draft.kind === 'arrow') {
      this.draft = { ...this.draft, to: clamped };
      this.onChange();
      return true;
    }

    return false;
  }

  handlePointerUp(): boolean {
    if (this.options.tool === 'select' && this.dragBaseItem) {
      this.dragBaseItem = null;
      this.dragStartUv = null;
      if (this.dragSnapshotPushed) {
        this.dragSnapshotPushed = false;
        this.persist();
      }
      return true;
    }

    if (!this.draft) {
      return false;
    }

    const finished = this.draft;
    this.draft = null;
    if (finished.kind === 'draw' && finished.points.length >= 2) {
      this.addItem(finished);
    } else if (
      finished.kind === 'arrow' &&
      Math.hypot(finished.to.u - finished.from.u, finished.to.v - finished.from.v) >= 0.015
    ) {
      this.addItem(finished);
    } else {
      this.onChange();
    }
    return true;
  }

  togglePlay(): void {
    if (this.isPlaying()) {
      this.stopPlay();
      this.onChange();
      return;
    }
    if (this.plan.steps.length < 2) {
      this.onNotice('Add at least 2 steps to animate the strategy.');
      return;
    }
    const startIndex =
      this.plan.activeStepIndex >= this.plan.steps.length - 1 ? 0 : this.plan.activeStepIndex;
    let currentIndex = startIndex;
    let segmentStart = performance.now();

    const tick = (now: number): void => {
      if (currentIndex >= this.plan.steps.length - 1) {
        this.playItems = null;
        this.playFrame = 0;
        this.plan = { ...this.plan, activeStepIndex: this.plan.steps.length - 1 };
        this.onChange();
        return;
      }
      const elapsed = now - segmentStart;
      const t = Math.min(1, elapsed / PLAY_STEP_DURATION_MS);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      this.playItems = interpolateStepItems(
        this.plan.steps[currentIndex].items,
        this.plan.steps[currentIndex + 1].items,
        eased,
      );
      if (this.plan.activeStepIndex !== currentIndex) {
        this.plan = { ...this.plan, activeStepIndex: currentIndex };
      }
      this.onChange();
      if (t >= 1) {
        currentIndex += 1;
        segmentStart = now;
      }
      this.playFrame = requestAnimationFrame(tick);
    };

    this.playFrame = requestAnimationFrame(tick);
    this.onChange();
  }

  stopPlay(): void {
    if (this.playFrame !== 0) {
      cancelAnimationFrame(this.playFrame);
      this.playFrame = 0;
    }
    this.playItems = null;
  }

  downloadJson(): void {
    const filename = `opzone-strat-${this.plan.mapKey}.json`;
    const blob = new Blob([serializeStrategyPlan(this.plan)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    this.onNotice(`Saved ${filename}.`);
  }

  importJson(text: string): boolean {
    const parsed = parseStrategyPlan(text, this.plan.mapKey);
    if (!parsed) {
      this.onNotice('Invalid strategy JSON file.');
      return false;
    }
    this.stopPlay();
    this.pushUndo();
    this.plan = { ...parsed, mapKey: this.plan.mapKey };
    this.selectedId = null;
    this.persist();
    this.onNotice(`Loaded ${parsed.steps.length} step${parsed.steps.length === 1 ? '' : 's'}.`);
    return true;
  }

  resetAll(): void {
    this.stopPlay();
    this.pushUndo();
    this.plan = createEmptyPlan(this.plan.mapKey);
    this.selectedId = null;
    this.persist();
  }
}