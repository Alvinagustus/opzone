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
  private readonly coverageFill: HTMLElement;
  private readonly prevented: HTMLElement;
  private readonly active: HTMLElement;
  private readonly blocked: HTMLElement;
  private readonly deaths: HTMLElement;
  private readonly live: HTMLElement;
  private readonly mapStatus: HTMLElement;
  private readonly mapNotice: HTMLElement;
  private readonly pointer: HTMLElement;
  private readonly nearestCallout: HTMLElement;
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
    this.coverageFill = requireElement<HTMLElement>('coverage-fill');
    this.prevented = requireElement<HTMLElement>('stat-prevented');
    this.active = requireElement<HTMLElement>('stat-active');
    this.blocked = requireElement<HTMLElement>('stat-blocked');
    this.deaths = requireElement<HTMLElement>('stat-deaths');
    this.live = requireElement<HTMLElement>('stats-live');
    this.mapStatus = requireElement<HTMLElement>('map-status');
    this.mapNotice = requireElement<HTMLElement>('map-notice');
    this.pointer = requireElement<HTMLElement>('pointer-coordinates');
    this.nearestCallout = requireElement<HTMLElement>('nearest-callout');
    this.solverResult = requireElement<HTMLElement>('solver-result');
    this.statsEmpty = requireElement<HTMLElement>('stats-empty');
    this.utilityList = requireElement<HTMLOListElement>('utility-list');
    this.utilityEmpty = requireElement<HTMLElement>('utility-empty');
    this.utilityCount = requireElement<HTMLElement>('utility-count');
    this.deleteButton = requireElement<HTMLButtonElement>('delete-selected');
    this.clearButton = requireElement<HTMLButtonElement>('clear-utilities');
  }

  render(stats: BlockStats, deathsCount: number, announce: boolean): void {
    this.denied.textContent = formatPercent(stats.deniedPercent);
    this.coverageFill.style.transform = `scaleX(${stats.deniedPercent / 100})`;
    this.prevented.textContent = formatCount(stats.blockedKills);
    this.active.textContent = formatCount(stats.activeKills);
    this.blocked.textContent = formatCount(stats.blockedKills);
    this.deaths.textContent = formatCount(deathsCount);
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
        )} Operator deaths. No Operator kills match the current filters.`;
      } else {
        this.mapStatus.textContent = `${formatCount(stats.activeKills)} active sightlines, ${formatCount(
          deathsCount,
        )} Operator deaths, ${formatCount(stats.blockedKills)} blocked by ${stats.utilityCount} placed ${
          stats.utilityCount === 1 ? 'utility' : 'utilities'
        }`;
      }
    }
  }

  setNotice(message: string): void {
    this.mapNotice.textContent = message;
  }

  setPointerInfo(info: PointerInfo | null): void {
    this.pointer.textContent = info
      ? `X ${info.gameX.toFixed(0)}  Y ${info.gameY.toFixed(0)}  u ${info.u.toFixed(3)}  v ${info.v.toFixed(3)}`
      : '';
    this.nearestCallout.textContent = info?.label ? `Near ${info.label}` : '';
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
      item.className = 'utility-item';

      const selectButton = document.createElement('button');
      selectButton.type = 'button';
      selectButton.setAttribute('aria-pressed', String(utility.id === selectedId));
      const title = document.createElement('span');
      title.className = 'utility-item-title';
      title.textContent = `${index + 1}. ${utilityLabel(type)}`;
      const meta = document.createElement('span');
      meta.className = 'utility-item-meta';
      meta.textContent = utility.kind === 'circle'
        ? `R ${utility.radius}u`
        : `Length ${Math.round(wallLength(utility))}u`;
      const coords = document.createElement('span');
      coords.className = 'coordinates';
      coords.textContent = utility.kind === 'circle'
        ? formatPoint(utility)
        : `A ${formatPoint({ x: utility.ax, y: utility.ay })}\nB ${formatPoint({ x: utility.bx, y: utility.by })}`;
      selectButton.append(title, meta, coords);
      selectButton.addEventListener('click', () => {
        const event = new CustomEvent('utility-select', { detail: utility.id, bubbles: true });
        this.utilityList.dispatchEvent(event);
      });

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'remove-utility';
      removeButton.setAttribute('aria-label', `Delete utility ${index + 1}, ${utilityLabel(type)}`);
      removeButton.addEventListener('click', () => {
        const event = new CustomEvent('utility-delete', { detail: utility.id, bubbles: true });
        this.utilityList.dispatchEvent(event);
      });

      item.append(selectButton, removeButton);
      this.utilityList.appendChild(item);
    });
  }
}
