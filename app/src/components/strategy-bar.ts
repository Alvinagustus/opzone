import { requireElement } from '../dom';
import {
  AGENT_ROLES,
  MAX_AGENTS_PER_TEAM,
  STRATEGY_COLORS,
  activeStep,
  countTeamAgents,
  isTypingTarget,
  type StrategyTeam,
  type StrategyTool,
  type StrategyWeight,
} from '../strategy/types';
import type { StrategyController } from '../strategy/controller';

const TOOL_DEFS: { tool: StrategyTool; label: string; key: string }[] = [
  { tool: 'utility', label: 'Smoke', key: 'U' },
  { tool: 'select', label: 'Move', key: 'V' },
  { tool: 'draw', label: 'Draw', key: 'D' },
  { tool: 'arrow', label: 'Arrow', key: 'A' },
  { tool: 'note', label: 'Note', key: 'T' },
  { tool: 'agent', label: 'Agent', key: 'P' },
  { tool: 'spike', label: 'Spike', key: 'S' },
  { tool: 'erase', label: 'Erase', key: 'E' },
];

export class StrategyBar {
  private readonly controller: StrategyController;
  private readonly toolsRow: HTMLElement;
  private readonly optionsRow: HTMLElement;
  private readonly stepsRow: HTMLElement;
  private readonly stepNameInput: HTMLInputElement;
  private readonly stepClockInput: HTMLInputElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly deleteStepBtn: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;
  private readonly dock: HTMLElement;
  private readonly modeSightlinesBtn: HTMLButtonElement;
  private readonly modeStrategyBtn: HTMLButtonElement;
  private readonly overlayCheckbox: HTMLInputElement;

  constructor(controller: StrategyController) {
    this.controller = controller;
    this.toolsRow = requireElement<HTMLElement>('strat-tools');
    this.optionsRow = requireElement<HTMLElement>('strat-options');
    this.stepsRow = requireElement<HTMLElement>('strat-steps');
    this.stepNameInput = requireElement<HTMLInputElement>('strat-step-name');
    this.stepClockInput = requireElement<HTMLInputElement>('strat-step-clock');
    this.undoBtn = requireElement<HTMLButtonElement>('strat-undo');
    this.redoBtn = requireElement<HTMLButtonElement>('strat-redo');
    this.playBtn = requireElement<HTMLButtonElement>('strat-play');
    this.deleteStepBtn = requireElement<HTMLButtonElement>('strat-del-step');
    this.fileInput = requireElement<HTMLInputElement>('strat-file-input');
    this.dock = requireElement<HTMLElement>('strategy-dock');
    this.modeSightlinesBtn = requireElement<HTMLButtonElement>('mode-sightlines');
    this.modeStrategyBtn = requireElement<HTMLButtonElement>('mode-strategy');
    this.overlayCheckbox = requireElement<HTMLInputElement>('strat-show-sightlines');

    this.buildToolButtons();
    this.wireActions();
    this.wireKeyboard();
    this.render();
  }

  private buildToolButtons(): void {
    this.toolsRow.replaceChildren();
    for (const def of TOOL_DEFS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'strat-btn';
      btn.dataset.tool = def.tool;
      btn.title = `${def.label} (${def.key})`;
      const label = document.createElement('span');
      label.textContent = def.label;
      const kbd = document.createElement('kbd');
      kbd.textContent = def.key;
      btn.append(label, kbd);
      btn.addEventListener('click', () => {
        this.controller.setTool(def.tool);
      });
      this.toolsRow.appendChild(btn);
    }
  }

  private wireActions(): void {
    this.modeSightlinesBtn.addEventListener('click', () => this.controller.setMode('sightlines'));
    this.modeStrategyBtn.addEventListener('click', () => this.controller.setMode('strategy'));
    this.overlayCheckbox.addEventListener('change', () =>
      this.controller.setShowSightlinesOverlay(this.overlayCheckbox.checked),
    );
    this.undoBtn.addEventListener('click', () => this.controller.undo());
    this.redoBtn.addEventListener('click', () => this.controller.redo());
    this.playBtn.addEventListener('click', () => this.controller.togglePlay());
    requireElement<HTMLButtonElement>('strat-add-step').addEventListener('click', () =>
      this.controller.addStep(),
    );
    this.deleteStepBtn.addEventListener('click', () => this.controller.deleteCurrentStep());
    requireElement<HTMLButtonElement>('strat-clear').addEventListener('click', () =>
      this.controller.clearCurrentStep(),
    );
    requireElement<HTMLButtonElement>('strat-save-json').addEventListener('click', () =>
      this.controller.downloadJson(),
    );
    requireElement<HTMLButtonElement>('strat-load-json').addEventListener('click', () =>
      this.fileInput.click(),
    );
    this.fileInput.addEventListener('change', async () => {
      const file = this.fileInput.files?.[0];
      if (!file) {
        return;
      }
      const text = await file.text();
      this.controller.importJson(text);
      this.fileInput.value = '';
    });

    const commitMeta = (): void => {
      this.controller.updateCurrentStepMeta(
        this.stepNameInput.value.trim(),
        this.stepClockInput.value.trim(),
      );
    };
    this.stepNameInput.addEventListener('change', commitMeta);
    this.stepClockInput.addEventListener('change', commitMeta);
  }

  private wireKeyboard(): void {
    document.addEventListener('keydown', (event) => {
      if (this.controller.getMode() !== 'strategy' || isTypingTarget(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          this.controller.redo();
        } else {
          this.controller.undo();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && key === 'y') {
        event.preventDefault();
        this.controller.redo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (key === 'delete' || key === 'backspace') {
        if (this.controller.getTool() === 'select' && this.controller.deleteSelected()) {
          event.preventDefault();
        }
        return;
      }
      const match = TOOL_DEFS.find((d) => d.key.toLowerCase() === key);
      if (match) {
        this.controller.setTool(match.tool);
      }
    });
  }

  private renderOptions(): void {
    const opts = this.controller.getOptions();
    this.optionsRow.replaceChildren();

    if (opts.tool === 'draw' || opts.tool === 'arrow' || opts.tool === 'note') {
      const palette = document.createElement('div');
      palette.className = 'strat-swatches';
      for (const color of STRATEGY_COLORS) {
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'strat-swatch';
        swatch.style.setProperty('--swatch', color.hex);
        swatch.title = color.label;
        swatch.setAttribute('aria-label', color.label);
        swatch.setAttribute('aria-pressed', String(opts.color === color.hex));
        swatch.addEventListener('click', () => this.controller.setOption('color', color.hex));
        palette.appendChild(swatch);
      }
      this.optionsRow.appendChild(palette);
    }

    if (opts.tool === 'draw' || opts.tool === 'arrow') {
      const weights = document.createElement('div');
      weights.className = 'strat-pill-group';
      for (const weight of [2, 4, 7] as StrategyWeight[]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'strat-pill';
        btn.textContent = `${weight}px`;
        btn.setAttribute('aria-pressed', String(opts.weight === weight));
        btn.addEventListener('click', () => this.controller.setOption('weight', weight));
        weights.appendChild(btn);
      }
      const dashedBtn = document.createElement('button');
      dashedBtn.type = 'button';
      dashedBtn.className = 'strat-pill';
      dashedBtn.textContent = 'Dashed';
      dashedBtn.setAttribute('aria-pressed', String(opts.dashed));
      dashedBtn.addEventListener('click', () => this.controller.setOption('dashed', !opts.dashed));
      weights.appendChild(dashedBtn);
      this.optionsRow.appendChild(weights);
    }

    if (opts.tool === 'agent') {
      const teamGroup = document.createElement('div');
      teamGroup.className = 'strat-pill-group';
      const stepItems = activeStep(this.controller.getPlan()).items;
      for (const team of ['ally', 'enemy'] as StrategyTeam[]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `strat-pill strat-team-${team}`;
        const count = countTeamAgents(stepItems, team);
        btn.textContent = `${team === 'ally' ? 'Ally' : 'Enemy'} ${count}/${MAX_AGENTS_PER_TEAM}`;
        btn.setAttribute('aria-pressed', String(opts.team === team));
        btn.addEventListener('click', () => this.controller.setOption('team', team));
        teamGroup.appendChild(btn);
      }
      this.optionsRow.appendChild(teamGroup);

      const roleGroup = document.createElement('div');
      roleGroup.className = 'strat-pill-group';
      for (const role of AGENT_ROLES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'strat-pill';
        btn.textContent = role;
        btn.setAttribute('aria-pressed', String(opts.role === role));
        btn.addEventListener('click', () => this.controller.setOption('role', role));
        roleGroup.appendChild(btn);
      }
      this.optionsRow.appendChild(roleGroup);
    }

    this.optionsRow.hidden = this.optionsRow.childElementCount === 0;
  }

  private renderSteps(): void {
    const plan = this.controller.getPlan();
    this.stepsRow.replaceChildren();
    plan.steps.forEach((step, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'strat-step-pill';
      btn.setAttribute('aria-pressed', String(index === plan.activeStepIndex));
      const clock = document.createElement('span');
      clock.className = 'strat-step-clock';
      clock.textContent = step.clock;
      const name = document.createElement('span');
      name.textContent = `${index + 1}. ${step.name}`;
      btn.append(name, clock);
      btn.addEventListener('click', () => this.controller.selectStep(index));
      this.stepsRow.appendChild(btn);
    });
    const current = activeStep(plan);
    if (document.activeElement !== this.stepNameInput) {
      this.stepNameInput.value = current.name;
    }
    if (document.activeElement !== this.stepClockInput) {
      this.stepClockInput.value = current.clock;
    }
    this.deleteStepBtn.disabled = plan.steps.length <= 1;
  }

  render(): void {
    const isStrategy = this.controller.getMode() === 'strategy';
    this.dock.hidden = !isStrategy;
    this.modeSightlinesBtn.setAttribute('aria-selected', String(!isStrategy));
    this.modeStrategyBtn.setAttribute('aria-selected', String(isStrategy));
    this.overlayCheckbox.checked = this.controller.getShowSightlinesOverlay();
    document.body.dataset.mode = this.controller.getMode();
    const activeTool = this.controller.getTool();
    this.toolsRow.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.tool === activeTool));
    });
    this.undoBtn.disabled = !this.controller.canUndo();
    this.redoBtn.disabled = !this.controller.canRedo();
    this.playBtn.textContent = this.controller.isPlaying() ? 'Stop' : 'Play';
    this.playBtn.setAttribute('aria-pressed', String(this.controller.isPlaying()));
    this.renderOptions();
    this.renderSteps();
  }
}