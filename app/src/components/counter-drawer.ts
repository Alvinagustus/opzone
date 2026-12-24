import type { DeathRecord } from '../types';
import type { DrawerState } from '../state';
import { drawerSubjectLine } from '../state';
import { BRIEF_FILENAME, buildBriefMarkdown } from '../data/brief';
import { summarizeCounterDeaths, type RankedCount } from '../data/stats';
import { copyText, downloadMarkdown } from '../clipboard';
import { requireElement } from '../dom';
import { formatClock } from '../format';

export class CounterDrawer {
  private readonly root: HTMLElement;
  private readonly heading: HTMLElement;
  private readonly subject: HTMLElement;
  private readonly summary: HTMLElement;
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
    this.root = requireElement<HTMLElement>('counter-drawer');
    this.heading = requireElement<HTMLElement>('drawer-heading');
    this.subject = requireElement<HTMLElement>('drawer-subject');
    this.summary = requireElement<HTMLElement>('drawer-summary');
    this.rounds = requireElement<HTMLOListElement>('drawer-rounds');
    this.empty = requireElement<HTMLElement>('drawer-empty');
    this.feedback = requireElement<HTMLElement>('drawer-feedback');
    this.copyButton = requireElement<HTMLButtonElement>('copy-brief');
    this.downloadButton = requireElement<HTMLButtonElement>('download-brief');
    this.closeButton = requireElement<HTMLButtonElement>('close-drawer');
    this.fallbackWrap = requireElement<HTMLElement>('brief-fallback-wrap');
    this.fallbackText = requireElement<HTMLTextAreaElement>('brief-fallback');
    this.onCopy = onCopy;
    this.onDownload = onDownload;
    this.onClose = onClose;
    this.copyButton.addEventListener('click', () => this.onCopy());
    this.downloadButton.addEventListener('click', () => this.onDownload());
    this.closeButton.addEventListener('click', () => this.onClose());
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

  private setFeedback(message: string): void {
    this.feedback.textContent = message;
  }

  private showFallback(text: string): void {
    this.fallbackWrap.hidden = false;
    this.fallbackText.value = text;
    this.fallbackText.focus();
    this.fallbackText.select();
  }

  getBriefMarkdown(): string {
    if (!this.state) {
      return '';
    }
    return buildBriefMarkdown(this.state);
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
    this.subject.textContent = drawerSubjectLine(state);
    this.rounds.replaceChildren();
    if (state.deaths.length === 0) {
      this.summary.hidden = true;
      this.summary.replaceChildren();
      this.empty.hidden = false;
      this.empty.textContent = 'No Operator deaths match these filters.';
    } else {
      this.empty.hidden = true;
      this.renderSummary(state.deaths);
      for (const death of state.deaths) {
        this.rounds.appendChild(this.buildRoundItem(death));
      }
    }
  }

  private renderSummary(deaths: readonly DeathRecord[]): void {
    const agg = summarizeCounterDeaths(deaths, 3);
    this.summary.hidden = false;

    const buildGroup = (title: string, items: RankedCount[], emptyText: string): HTMLElement => {
      const wrap = document.createElement('div');
      wrap.className = 'summary-group';
      const heading = document.createElement('h3');
      heading.textContent = title;
      wrap.appendChild(heading);
      if (items.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'hint';
        empty.textContent = emptyText;
        wrap.appendChild(empty);
        return wrap;
      }
      const list = document.createElement('ul');
      list.className = 'summary-pills';
      for (const item of items) {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = item.label;
        const count = document.createElement('strong');
        count.textContent = `${item.count}/${agg.totalDeaths}`;
        li.append(label, count);
        list.appendChild(li);
      }
      wrap.appendChild(list);
      return wrap;
    };

    const note = document.createElement('p');
    note.className = 'summary-note';
    note.textContent = `${agg.deathsWithPreUtil} of ${agg.totalDeaths} deaths had enemy utility within 5 s (temporal proximity only).`;

    this.summary.replaceChildren(
      note,
      buildGroup(
        'Top pre-death utility (≤ 5 s)',
        agg.topPreUtil,
        'No enemy utility recorded in the 5 s window.',
      ),
      buildGroup('Top Op-killing weapons', agg.topWeapons, 'No killer weapons recorded.'),
    );
  }

  private buildRoundItem(death: DeathRecord): HTMLLIElement {
    const item = document.createElement('li');
    item.className = 'round-item';

    const head = document.createElement('div');
    head.className = 'round-head';
    const left = document.createElement('span');
    left.textContent = `Series ${death.series_id} / ${death.round_id}`;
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
      preUtil.textContent = 'No enemy utility in the previous 5 s.';
    } else {
      const strong = document.createElement('strong');
      strong.textContent = 'Previous 5 s (effect unconfirmed): ';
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
