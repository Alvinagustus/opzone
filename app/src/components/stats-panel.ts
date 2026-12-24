import type { PlacedUtility } from '../types';
import type { BlockStats } from '../data/stats';
import { formatPercent } from '../data/stats';
import { formatCount, formatPoint } from '../format';
import { utilityLabel, utilityTypeById, wallLength } from '../data/utilities';
import { MAX_UTILITIES } from '../constants';
import { requireElement } from '../dom';
import type { PointerInfo } from '../canvas/tactical-map';

export class StatsPanel {
  private readonly denied: HTMLElement;
  private readonly prevented: HTMLElement;
  private readonly active: HTMLElement;
  private readonly blocked: HTMLElement;
  private readonly deaths: HTMLElement;
  private readonly utilities: HTMLElement;
  private readonly live: HTMLElement;
  private readonly mapStatus: HTMLElement;
  private readonly mapNotice: HTMLElement;
  private readonly pointer: HTMLElement;
  private readonly solverResult: HTMLElement;
  private readonly statsEmpty: HTMLElement;
  private readonly utilityList: HTMLOListElement;
  private readonly utilityEmpty: HTMLElement;
  private readonly utilityCount: HTMLElement;
  private readonly deleteButton: HTMLButtonElement;
  private readonly clearButton: HTMLButtonElement;
  private lastAnnounced = '';

  constructor() {
    this.denied = requireElement<HTMLElement>('stat-denied');
    this.prevented = requireElement<HTMLElement>('stat-prevented');
    this.active = requireElement<HTMLElement>('stat-active');
    this.blocked = requireElement<HTMLElement>('stat-blocked');
    this.deaths = requireElement<HTMLElement>('stat-deaths');
    this.utilities = requireElement<HTMLElement>('stat-utilities');
    this.live = requireElement<HTMLElement>('stats-live');
    this.mapStatus = requireElement<HTMLElement>('map-status');
    this.mapNotice = requireElement<HTMLElement>('map-notice');
    this.pointer = requireElement<HTMLElement>('pointer-readout');
    this.solverResult = requireElement<HTMLElement>('solver-result');
    this.statsEmpty = requireElement<HTMLElement>('stats-empty');
    this.utilityList = requireElement<HTMLOListElement>('utility-list');
    this.utilityEmpty = requireElement<HTMLElement>('utility-empty');
    this.utilityCount = requireElement<HTMLElement>('utility-count');
    this.deleteButton = requireElement<HTMLButtonElement>('delete-selected');
    this.clearButton = requireElement<HTMLButtonElement>('clear-utilities');
    this.utilities.textContent = `0 / ${MAX_UTILITIES}`;
    this.utilityCount.textContent = `0 / ${MAX_UTILITIES}`;
  }

  render(stats: BlockStats, deathsCount: number, announce: boolean): void {
    this.denied.textContent = formatPercent(stats.deniedPercent);
    this.prevented.textContent = formatCount(stats.blockedKills);
    this.active.textContent = formatCount(stats.activeKills);
    this.blocked.textContent = formatCount(stats.blockedKills);
    this.deaths.textContent = formatCount(deathsCount);
    this.utilities.textContent = `${stats.utilityCount} / ${MAX_UTILITIES}`;
    this.statsEmpty.hidden = stats.activeKills > 0;
    if (announce) {
      const message = `${formatPercent(stats.deniedPercent)} of ${stats.activeKills} active sightlines denied, ${stats.blockedKills} pro kills prevented`;
      if (message !== this.lastAnnounced) {
        this.lastAnnounced = message;
        this.live.textContent = message;
      }
      if (stats.activeKills === 0) {
        this.mapStatus.textContent = `${formatCount(
          deathsCount,
        )} Op Deaths, 0 active sightlines. No Operator kills match the current filters. Change Team, Map, Side, Player or Round phase.`;
      } else {
        this.mapStatus.textContent = `${formatCount(stats.activeKills)} active sightlines, ${formatCount(
          deathsCount,
        )} Op Deaths, ${formatCount(stats.blockedKills)} blocked by ${stats.utilityCount} placed ${
          stats.utilityCount === 1 ? 'utility' : 'utilities'
        }`;
      }
    }
  }

  setNotice(message: string): void {
    this.mapNotice.textContent = message;
  }

  setPointerInfo(info: PointerInfo | null): void {
    if (!info) {
      this.pointer.textContent = 'Move the pointer over the map to read game coordinates.';
      return;
    }
    const callout = info.label ? ` | nearest callout: ${info.label}` : '';
    this.pointer.textContent = `Game (${info.gameX.toFixed(0)}, ${info.gameY.toFixed(
      0,
    )}) units | minimap (${info.u.toFixed(3)}, ${info.v.toFixed(3)})${callout}`;
  }

  showSolverResult(text: string | null): void {
    if (text === null) {
      this.solverResult.hidden = true;
      this.solverResult.textContent = '';
      return;
    }
    this.solverResult.hidden = false;
    this.solverResult.textContent = text;
  }

  renderUtilityList(utilities: readonly PlacedUtility[], selectedId: number | null): void {
    this.utilityCount.textContent = `${utilities.length} / ${MAX_UTILITIES}`;
    this.utilityEmpty.hidden = utilities.length > 0;
    this.deleteButton.disabled = selectedId === null;
    this.clearButton.disabled = utilities.length === 0;
    this.utilityList.replaceChildren();
    utilities.forEach((utility, index) => {
      const type = utilityTypeById(utility.typeId);
      const item = document.createElement('li');
      item.className = `utility-item${utility.id === selectedId ? ' selected' : ''}`;
      item.style.setProperty('--utility-color', type.color);

      const text = document.createElement('div');
      text.className = 'utility-item-text';
      const title = document.createElement('div');
      title.className = 'utility-item-title';
      title.textContent = `${index + 1}. ${utilityLabel(type)}`;
      const meta = document.createElement('div');
      meta.className = 'utility-item-meta';
      if (utility.kind === 'circle') {
        meta.textContent = `R ${utility.radius} units | center ${formatPoint({ x: utility.x, y: utility.y })}`;
      } else {
        meta.textContent = `length ${Math.round(wallLength(utility))} units | A ${formatPoint({
          x: utility.ax,
          y: utility.ay,
        })} B ${formatPoint({ x: utility.bx, y: utility.by })}`;
      }
      text.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'utility-item-actions';

      const selectButton = document.createElement('button');
      selectButton.type = 'button';
      selectButton.className = 'icon-btn';
      selectButton.textContent = utility.id === selectedId ? 'Selected' : 'Select';
      selectButton.setAttribute('aria-label', `Select utility ${index + 1}, ${utilityLabel(type)}`);
      selectButton.addEventListener('click', () => {
        const event = new CustomEvent('utility-select', { detail: utility.id, bubbles: true });
        this.utilityList.dispatchEvent(event);
      });

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'icon-btn';
      removeButton.textContent = 'Delete';
      removeButton.setAttribute('aria-label', `Delete utility ${index + 1}, ${utilityLabel(type)}`);
      removeButton.addEventListener('click', () => {
        const event = new CustomEvent('utility-delete', { detail: utility.id, bubbles: true });
        this.utilityList.dispatchEvent(event);
      });

      actions.append(selectButton, removeButton);
      item.append(text, actions);
      this.utilityList.appendChild(item);
    });
  }
}
