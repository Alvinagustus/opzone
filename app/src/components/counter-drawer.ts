import type {
  DeathRecord,
  Filters,
  MapMeta,
  PlacedUtility,
} from '../types';
import type { BlockStats } from '../data/stats';
import { BRIEF_FILENAME, buildBriefMarkdown, copyText, downloadMarkdown } from '../data/brief';
import { PHASE_LABELS } from '../data/filters';
import { formatClock, sideLabel } from '../format';

export interface DrawerState {
  filters: Filters;
  teamLabel: string;
  teamId: string | null;
  player: string | null;
  mapMeta: MapMeta;
  stats: BlockStats;
  utilities: readonly PlacedUtility[];
  deaths: readonly DeathRecord[];
  subjectLabel: string;
}

export class CounterDrawer {
  private readonly root: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly subject: HTMLElement;
  private readonly rounds: HTMLOListElement;
  private readonly empty: HTMLElement;
  private readonly feedback: HTMLElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly downloadButton: HTMLButtonElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly fallbackWrap: HTMLElement;
  private readonly fallbackText: HTMLTextAreaElement;
  private state: DrawerState | null = null;
  private readonly onCopy: () => void;
  private readonly onDownload: () => void;
  private readonly onClose: () => void;

  constructor(
    onCopy: () => void,
    onDownload: () => void,
    onClose: () => void,
  ) {
    this.root = document.getElementById('counter-drawer') as HTMLElement;
    this.heading = document.getElementById('drawer-heading') as HTMLElement;
    this.subject = document.getElementById('drawer-subject') as HTMLElement;
    this.rounds = document.getElementById('drawer-rounds') as HTMLOListElement;
    this.empty = document.getElementById('drawer-empty') as HTMLElement;
    this.feedback = document.getElementById('drawer-feedback') as HTMLElement;
    this.copyButton = document.getElementById('copy-brief') as HTMLButtonElement;
    this.downloadButton = document.getElementById('download-brief') as HTMLButtonElement;
    this.closeButton = document.getElementById('close-drawer') as HTMLButtonElement;
    this.fallbackWrap = document.getElementById('brief-fallback-wrap') as HTMLElement;
    this.fallbackText = document.getElementById('brief-fallback') as HTMLTextAreaElement;
    this.onCopy = onCopy;
    this.onDownload = onDownload;
    this.onClose = onClose;
    this.copyButton.addEventListener('click', () => this.onCopy());
    this.downloadButton.addEventListener('click', () => this.onDownload());
    this.closeButton.addEventListener('click', () => this.onClose());
  }

  isOpen(): boolean {
    return !this.root.hidden;
  }

  open(state: DrawerState, moveFocus: boolean): void {
    this.state = state;
    this.root.hidden = false;
    this.feedback.textContent = '';
    this.fallbackWrap.hidden = true;
    this.render();
    if (moveFocus) {
      this.heading.focus();
    }
  }

  update(state: DrawerState): void {
    this.state = state;
    if (!this.root.hidden) {
      this.render();
    }
  }

  close(): void {
    this.root.hidden = true;
    this.state = null;
  }

  getState(): DrawerState | null {
    return this.state;
  }

  setFeedback(message: string): void {
    this.feedback.textContent = message;
  }

  showFallback(text: string): void {
    this.fallbackWrap.hidden = false;
    this.fallbackText.value = text;
    this.fallbackText.focus();
    this.fallbackText.select();
  }

  getBriefMarkdown(): string {
    if (!this.state) {
      return '';
    }
    return buildBriefMarkdown({
      filters: this.state.filters,
      teamLabel: this.state.teamLabel,
      teamId: this.state.teamId,
      mapMeta: this.state.mapMeta,
      stats: this.state.stats,
      utilities: this.state.utilities,
      deaths: this.state.deaths,
      player: this.state.player,
    });
  }

  exportFilename(): string {
    return BRIEF_FILENAME;
  }

  async copyBrief(): Promise<boolean> {
    if (!this.state) {
      return false;
    }
    const text = this.getBriefMarkdown();
    const ok = await copyText(text);
    if (ok) {
      this.setFeedback('Anti-Op Brief copied to clipboard.');
    } else {
      this.setFeedback(
        'Clipboard is unavailable here. The brief Markdown is shown below so it can be selected and copied manually.',
      );
      this.showFallback(text);
    }
    return ok;
  }

  downloadBrief(): void {
    if (!this.state) {
      return;
    }
    downloadMarkdown(this.getBriefMarkdown(), BRIEF_FILENAME);
    this.setFeedback(`Downloaded ${BRIEF_FILENAME}.`);
  }

  private render(): void {
    const state = this.state;
    if (!state) {
      return;
    }
    const playerText = state.player ?? (state.filters.player === 'all' ? 'All players' : state.filters.player);
    this.subject.textContent = `${state.subjectLabel} | ${state.mapMeta.name} | ${sideLabel(
      state.filters.side,
    )} | ${playerText} | ${PHASE_LABELS[state.filters.phase]}`;
    this.rounds.replaceChildren();
    if (state.deaths.length === 0) {
      this.empty.hidden = false;
      this.empty.textContent =
        'No Operator deaths recorded for this slice. There are no counter rounds to list.';
    } else {
      this.empty.hidden = true;
      for (const death of state.deaths) {
        this.rounds.appendChild(this.buildRoundItem(death));
      }
    }
  }

  private buildRoundItem(death: DeathRecord): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'round-item';

    const head = document.createElement('div');
    head.className = 'round-head';
    const left = document.createElement('span');
    left.textContent = `series ${death.series_id} | ${death.round_id}`;
    const right = document.createElement('span');
    right.textContent = formatClock(death.clock_s);
    head.append(left, right);

    const meta = document.createElement('div');
    meta.className = 'round-meta';
    const weapon = death.killer_weapon ?? 'none (ability or no weapon delta)';
    meta.textContent = `${death.player} (${death.agent}) killed by ${weapon}`;

    const preUtil = document.createElement('div');
    preUtil.className = 'round-pre-util';
    if (death.pre_util.length === 0) {
      preUtil.textContent = 'pre_util: none recorded within 5 s before death';
    } else {
      const strong = document.createElement('strong');
      strong.textContent = 'pre_util (temporal proximity within 5 s before death, not confirmed effect): ';
      preUtil.appendChild(strong);
      preUtil.appendChild(
        document.createTextNode(
          death.pre_util
            .map((cast) => `${cast.ability} by ${cast.agent} at -${cast.dt_s.toFixed(1)} s`)
            .join('; '),
        ),
      );
    }
    item.append(head, meta, preUtil);
    return item;
  }
}
