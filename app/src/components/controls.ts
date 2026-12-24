import type { Filters, KillRecord, MapMeta, Side, Team, UtilityType } from '../types';
import { PHASE_LABELS, PHASE_ORDER, playerOptions } from '../data/filters';
import { orderTeams } from '../data/bundle';
import { UTILITY_TYPES, metersLabel, utilityLabel, utilityMetaLabel } from '../data/utilities';
import { radioGroup, requireElement } from '../dom';

const UTILITY_ICONS: Record<string, string> = {
  'omen-dark-cover': 'M3 13q9-13 18 0M5 17q7-10 14 0M9 20q3-4 6 0',
  'brimstone-sky-smoke': 'M6 14a6 6 0 1 1 12 0M4 17h16M8 20h8M12 3v2',
  'viper-poison-cloud': 'M12 4 5 15l7 5 7-5zM9 14l3 2 3-2',
  'harbor-cove': 'M3 11q4 3 9 0t9 0M4 15q4 3 8 0t8 0M9 7l3-3 3 3',
  'astra-nebula': 'M12 4q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8z',
  'viper-toxic-screen': 'M2 17h5v5H2zM17 2h5v5h-5zM6 17 17 6M10 19l9-9',
};

function utilityIcon(type: UtilityType): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  const ring = type.kind === 'circle' ? 'M1 12a11 11 0 1 0 22 0 11 11 0 1 0-22 0' : '';
  path.setAttribute('d', ring + UTILITY_ICONS[type.id]);
  svg.append(path);
  return svg;
}

export interface ControlsCallbacks {
  onFiltersChange: (filters: Filters) => void;
  onOptimize: (k: 1 | 2) => void;
}

export interface ControlsContext {
  teams: readonly Team[];
  maps: readonly MapMeta[];
  allKills: readonly KillRecord[];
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
  private readonly sideRadios: HTMLInputElement[];
  private readonly palette: HTMLElement;
  private readonly solverButton: HTMLButtonElement;
  private readonly solverNote: HTMLElement;
  private readonly callbacks: ControlsCallbacks;
  private readonly kRadios: HTMLInputElement[];
  private readonly context: ControlsContext;
  private current: Filters;
  private selectedTypeId: string;

  constructor(callbacks: ControlsCallbacks, context: ControlsContext) {
    this.callbacks = callbacks;
    this.context = context;
    this.current = context.filters;
    this.selectedTypeId = context.selectedTypeId;
    this.teamSelect = requireElement<HTMLSelectElement>('filter-team');
    this.mapSelect = requireElement<HTMLSelectElement>('filter-map');
    this.playerSelect = requireElement<HTMLSelectElement>('filter-player');
    this.phaseSelect = requireElement<HTMLSelectElement>('filter-phase');
    this.sideRadios = radioGroup('filter-side');
    this.palette = requireElement<HTMLElement>('utility-palette');
    this.solverButton = requireElement<HTMLButtonElement>('auto-optimize');
    this.solverNote = requireElement<HTMLElement>('solver-note');
    this.kRadios = radioGroup('solver-k');

    this.buildSelects();
    this.buildPalette();
    this.bind();
    this.renderPlayerOptions();
    this.syncUtilityState();
  }

  private buildSelects(): void {
    this.teamSelect.replaceChildren();
    this.teamSelect.appendChild(option('all', `All teams (${this.context.teams.length})`));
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

    for (const radio of this.sideRadios) {
      radio.checked = radio.value === this.current.side;
    }
  }

  private buildPalette(): void {
    this.palette.replaceChildren();
    for (const type of UTILITY_TYPES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'utility-option';
      button.dataset.utilityType = type.id;
      button.title = utilityMetaLabel(type);
      button.setAttribute('aria-label', `${utilityLabel(type)}, ${button.title}`);

      const name = document.createElement('span');
      name.className = 'utility-name';
      const agent = document.createElement('span');
      agent.textContent = type.agent;
      name.append(type.ability, agent);

      const meta = document.createElement('span');
      meta.className = 'utility-meta';
      meta.textContent = type.kind === 'circle' ? metersLabel(type.radius) : 'Wall';

      button.append(utilityIcon(type), name, meta);
      button.addEventListener('click', () => {
        this.setSelectedType(type.id);
      });
      this.palette.appendChild(button);
    }
  }

  private bind(): void {
    this.teamSelect.addEventListener('change', () => {
      this.current = { ...this.current, team: this.teamSelect.value };
      this.emit();
    });
    this.mapSelect.addEventListener('change', () => {
      this.current = { ...this.current, map: this.mapSelect.value };
      this.emit();
    });
    this.playerSelect.addEventListener('change', () => {
      this.current = { ...this.current, player: this.playerSelect.value };
      this.emit();
    });
    this.phaseSelect.addEventListener('change', () => {
      const phase = this.phaseSelect.value;
      if (phase !== 'all' && phase !== 'early' && phase !== 'mid' && phase !== 'late') {
        return;
      }
      this.current = { ...this.current, phase };
      this.emit();
    });
    for (const radio of this.sideRadios) {
      radio.addEventListener('change', () => {
        if (radio.checked && (radio.value === 'attack' || radio.value === 'defense')) {
          this.current = { ...this.current, side: radio.value as Side };
          this.emit();
        }
      });
    }
    this.solverButton.addEventListener('click', () => {
      this.callbacks.onOptimize(this.selectedK());
    });
  }

  /** Re-render player options, reset a stale player, then emit the effective filters once. */
  private emit(): void {
    this.renderPlayerOptions();
    this.callbacks.onFiltersChange({ ...this.current });
  }

  private selectedK(): 1 | 2 {
    for (const radio of this.kRadios) {
      if (radio.checked) {
        return radio.value === '2' ? 2 : 1;
      }
    }
    return 1;
  }

  getSelectedType(): UtilityType {
    return UTILITY_TYPES.find((type) => type.id === this.selectedTypeId) ?? UTILITY_TYPES[0];
  }

  /**
   * Re-render player options from the current Team/Map/Side kill slice. If the
   * selected player no longer exists in that slice the filter resets to All players.
   */
  renderPlayerOptions(): void {
    const options = playerOptions(
      this.context.allKills,
      this.current.team,
      this.current.map,
      this.current.side,
    );
    if (this.current.player !== 'all' && !options.includes(this.current.player)) {
      this.current = { ...this.current, player: 'all' };
    }
    this.playerSelect.replaceChildren();
    this.playerSelect.appendChild(option('all', `All players (${options.length})`));
    for (const name of options) {
      this.playerSelect.appendChild(option(name, name));
    }
    this.playerSelect.value = this.current.player;
  }

  setSelectedType(typeId: string): void {
    this.selectedTypeId = typeId;
    this.syncUtilityState();
  }

  private syncUtilityState(): void {
    const buttons = this.palette.querySelectorAll<HTMLButtonElement>('.utility-option');
    buttons.forEach((button) => {
      button.setAttribute(
        'aria-pressed',
        button.dataset.utilityType === this.selectedTypeId ? 'true' : 'false',
      );
    });
    const type = this.getSelectedType();
    if (type.kind === 'wall') {
      this.solverButton.disabled = true;
      this.solverButton.setAttribute('aria-describedby', 'solver-note');
      this.solverNote.textContent =
        'Select a circular smoke to run the solver. Place Toxic Screen manually.';
    } else {
      this.solverButton.disabled = false;
      this.solverButton.removeAttribute('aria-describedby');
      this.solverNote.textContent = `Replaces placements with draggable ${type.ability} smokes (${metersLabel(type.radius)} radius).`;
    }
  }
}
