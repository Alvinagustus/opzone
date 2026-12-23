import type { Filters, MapMeta, PlayerFilter, Side, Team, TeamFilter, UtilityType } from '../types';
import { PHASE_LABELS, PHASE_ORDER, playerOptions } from '../data/filters';
import { orderTeams } from '../data/bundle';
import { UTILITY_TYPES, metersLabel, utilityLabel } from '../data/utilities';

export interface ControlsCallbacks {
  onFiltersChange: (filters: Filters, playerChanged: boolean) => void;
  onSelectUtilityType: (typeId: string) => void;
  onOptimize: (k: 1 | 2) => void;
}

export interface ControlsContext {
  teams: readonly Team[];
  maps: readonly MapMeta[];
  allKills: readonly import('../types').KillRecord[];
  filters: Filters;
  selectedTypeId: string;
}

function option(value: string, label: string): HTMLOptionElement {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = label;
  return element;
}

export class Controls {
  private readonly teamSelect: HTMLSelectElement;
  private readonly mapSelect: HTMLSelectElement;
  private readonly playerSelect: HTMLSelectElement;
  private readonly phaseSelect: HTMLSelectElement;
  private readonly palette: HTMLElement;
  private readonly solverButton: HTMLButtonElement;
  private readonly solverNote: HTMLElement;
  private readonly callbacks: ControlsCallbacks;
  private readonly kRadios: NodeListOf<HTMLInputElement>;
  private current: Filters;
  private selectedTypeId: string;
  private context: ControlsContext;

  constructor(callbacks: ControlsCallbacks, context: ControlsContext) {
    this.callbacks = callbacks;
    this.context = context;
    this.current = context.filters;
    this.selectedTypeId = context.selectedTypeId;
    this.teamSelect = document.getElementById('filter-team') as HTMLSelectElement;
    this.mapSelect = document.getElementById('filter-map') as HTMLSelectElement;
    this.playerSelect = document.getElementById('filter-player') as HTMLSelectElement;
    this.phaseSelect = document.getElementById('filter-phase') as HTMLSelectElement;
    this.palette = document.getElementById('utility-palette') as HTMLElement;
    this.solverButton = document.getElementById('auto-optimize') as HTMLButtonElement;
    this.solverNote = document.getElementById('solver-note') as HTMLElement;
    this.kRadios = document.querySelectorAll('input[name="solver-k"]');

    this.buildSelects();
    this.buildPalette();
    this.bind();
    this.renderPlayerOptions();
    this.syncUtilityState();
  }

  private buildSelects(): void {
    this.teamSelect.replaceChildren();
    this.teamSelect.appendChild(option('all', `All Pro Corpus (${this.context.teams.length} teams)`));
    for (const team of orderTeams(this.context.teams)) {
      const suffix = team.is_gc ? ' [GC]' : '';
      this.teamSelect.appendChild(option(team.id, `${team.name}${suffix}`));
    }
    this.teamSelect.value = this.current.team;

    this.mapSelect.replaceChildren();
    const sortedMaps = [...this.context.maps].sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const map of sortedMaps) {
      this.mapSelect.appendChild(option(map.key, map.name));
    }
    this.mapSelect.value = this.current.map;

    this.phaseSelect.replaceChildren();
    for (const phase of PHASE_ORDER) {
      this.phaseSelect.appendChild(option(phase, PHASE_LABELS[phase]));
    }
    this.phaseSelect.value = this.current.phase;

    const radios = document.querySelectorAll('input[name="filter-side"]');
    radios.forEach((radio) => {
      const input = radio as HTMLInputElement;
      input.checked = input.value === this.current.side;
    });
  }

  private buildPalette(): void {
    this.palette.replaceChildren();
    for (const type of UTILITY_TYPES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'utility-option';
      button.dataset.utilityType = type.id;
      button.style.setProperty('--utility-color', type.color);
      button.setAttribute('aria-pressed', type.id === this.selectedTypeId ? 'true' : 'false');

      const name = document.createElement('span');
      name.className = 'utility-name';
      const dot = document.createElement('span');
      dot.className = 'utility-dot';
      dot.setAttribute('aria-hidden', 'true');
      name.append(dot, document.createTextNode(utilityLabel(type)));

      const meta = document.createElement('span');
      meta.className = 'utility-meta';
      meta.textContent =
        type.kind === 'circle'
          ? `${type.radius} units / ${metersLabel(type.radius ?? 0)}`
          : 'Wall segment, 2 draggable ends';

      button.append(name, meta);
      button.addEventListener('click', () => {
        this.callbacks.onSelectUtilityType(type.id);
      });
      this.palette.appendChild(button);
    }
  }

  private bind(): void {
    this.teamSelect.addEventListener('change', () => {
      this.current = { ...this.current, team: this.teamSelect.value as TeamFilter };
      this.emit(true);
    });
    this.mapSelect.addEventListener('change', () => {
      this.current = { ...this.current, map: this.mapSelect.value };
      this.emit(true);
    });
    this.playerSelect.addEventListener('change', () => {
      this.current = { ...this.current, player: this.playerSelect.value as PlayerFilter };
      this.emit(true);
    });
    this.phaseSelect.addEventListener('change', () => {
      this.current = { ...this.current, phase: this.phaseSelect.value as Filters['phase'] };
      this.emit(true);
    });
    document.querySelectorAll('input[name="filter-side"]').forEach((radio) => {
      radio.addEventListener('change', (event) => {
        const input = event.currentTarget as HTMLInputElement;
        if (input.checked) {
          this.current = { ...this.current, side: input.value as Side };
          this.emit(true);
        }
      });
    });
    this.solverButton.addEventListener('click', () => {
      this.callbacks.onOptimize(this.selectedK());
    });
  }

  private emit(playerChanged: boolean): void {
    this.callbacks.onFiltersChange({ ...this.current }, playerChanged);
  }

  private selectedK(): 1 | 2 {
    for (const radio of this.kRadios) {
      if (radio.checked) {
        return radio.value === '2' ? 2 : 1;
      }
    }
    return 1;
  }

  getFilters(): Filters {
    return { ...this.current };
  }

  getSelectedK(): 1 | 2 {
    return this.selectedK();
  }

  getSelectedType(): UtilityType {
    return UTILITY_TYPES.find((type) => type.id === this.selectedTypeId) ?? UTILITY_TYPES[0];
  }

  /**
   * Re-render player options from the current Team/Map/Side kill slice. If the
   * selected player no longer exists in that slice the filter resets to All players.
   */
  renderPlayerOptions(): boolean {
    const options = playerOptions(
      this.context.allKills,
      this.current.team,
      this.current.map,
      this.current.side,
    );
    let reset = false;
    if (this.current.player !== 'all' && !options.includes(this.current.player)) {
      this.current = { ...this.current, player: 'all' };
      reset = true;
    }
    this.playerSelect.replaceChildren();
    this.playerSelect.appendChild(option('all', `All players (${options.length})`));
    for (const name of options) {
      this.playerSelect.appendChild(option(name, name));
    }
    this.playerSelect.value = this.current.player;
    return reset;
  }

  setSelectedType(typeId: string): void {
    this.selectedTypeId = typeId;
    this.syncUtilityState();
  }

  syncUtilityState(): void {
    const buttons = this.palette.querySelectorAll<HTMLButtonElement>('.utility-option');
    buttons.forEach((button) => {
      button.setAttribute('aria-pressed', button.dataset.utilityType === this.selectedTypeId ? 'true' : 'false');
    });
    const type = this.getSelectedType();
    if (type.kind === 'wall') {
      this.solverButton.disabled = true;
      this.solverButton.setAttribute('aria-describedby', 'solver-note');
      this.solverNote.textContent =
        'Auto-Optimize Smoke is disabled while Viper Toxic Screen is selected. The solver places circular smokes only. Select a circular smoke type to run it.';
    } else {
      this.solverButton.disabled = false;
      this.solverButton.removeAttribute('aria-describedby');
      this.solverNote.textContent = `The solver uses the selected ${utilityLabel(type)} radius: ${type.radius} units (${metersLabel(
        type.radius ?? 0,
      )}). It replaces placed utilities with the suggestions, which stay draggable.`;
    }
  }

  updateContext(context: Partial<ControlsContext>): void {
    this.context = { ...this.context, ...context };
  }
}
