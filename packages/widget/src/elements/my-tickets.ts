import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { CustomerBulletin, CustomerTicketList, CustomerTicketListItem } from '@tasuke/sdk';
import { errorKeyOf } from '../api/error-copy.js';
import { BulletinFeed } from './bulletin-feed.js';
import { bulletinStyles, renderBulletinDetail, renderHomeBulletins, renderNews } from './bulletin-view.js';
import type { Affecting } from './bulletin-view.js';
import { formatDay, formatShortDay } from '../format/dates.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { chevron, plus } from './icons.js';
import { renderState } from './state-view.js';
import { renderSolvedOn, renderStatus } from './status-label.js';
import { TasukeElement } from './tasuke-element.js';

/** Detail of `tasuke:ticket-selected`: the customer opened one of their requests. */
export interface TicketSelectedDetail {
  readonly ticketId: string;
}

/** Detail of `tasuke:bulletin-opened`: the customer opened an incident or a maintenance of the service (ADR-0173 §4). */
export interface BulletinOpenedDetail {
  readonly bulletinId: string;
}

/** Detail of `tasuke:new-ticket-requested`: the incident or maintenance the request is about, when it was opened from its detail (`bulletin-id` of the form). */
export interface NewTicketRequestedDetail {
  readonly bulletinId?: string;
}

type ListState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly key: MessageKey }
  | {
      readonly kind: 'ready';
      /** The first page: the one the groups are made of. */
      readonly items: readonly CustomerTicketListItem[];
      /** The older pages, in the API's order, shown below the groups and never regrouped, so what the customer is reading never moves. */
      readonly older: readonly CustomerTicketListItem[];
      readonly nextCursor: string | null;
      readonly loadingMore: boolean;
      readonly moreError: MessageKey | undefined;
      /** Set when a quiet reload failed: the requests stay on screen, with a notice and a way to read them again. */
      readonly refreshFailed: boolean;
    };

type Ready = Extract<ListState, { kind: 'ready' }>;

const readyWith = (page: CustomerTicketList): Ready => ({ kind: 'ready', items: page.items, older: [], nextCursor: page.nextCursor, loadingMore: false, moreError: undefined, refreshFailed: false });

const ORIGIN_KEYS: Readonly<Record<string, MessageKey>> = { FOLLOW_UP: 'myTickets.followUp', SPLIT: 'myTickets.split' };

type Category = CustomerTicketListItem['statusCategory'];
type Group = 'waiting' | 'inProgress' | 'done';
const GROUPS: readonly Group[] = ['waiting', 'inProgress', 'done'];

/** ADR-0107 point 6: what a request asks of the customer. A category this version does not know reads as in progress (clients tolerate new enum values). */
function groupOf(category: Category): Group {
  switch (category) {
    case 'WAITING_CUSTOMER':
      return 'waiting';
    case 'SOLVED':
    case 'CLOSED':
      return 'done';
    default:
      return 'inProgress';
  }
}

/** How many recent requests the home shows, apart from the one it highlights. */
const RECENT = 3;

const HOW_IT_WORKS: ReadonlyArray<readonly [MessageKey, MessageKey]> = [
  ['myTickets.steps.writeTitle', 'myTickets.steps.writeText'],
  ['myTickets.steps.reviewTitle', 'myTickets.steps.reviewText'],
  ['myTickets.steps.followTitle', 'myTickets.steps.followText'],
];

/**
 * «Tus consultas»: the customer's requests in this product. Two layouts (ADR-0107 point 6):
 *
 * - the full list (default): the first page grouped in «Esperan tu respuesta», «En curso» and «Resueltas y cerradas», each request a flat card (a closed one dashed),
 *   newest first inside its group; older pages load on request with the API's cursor and go below, in «Consultas anteriores», in the API's order and never
 *   regrouped, so nothing above them moves.
 * - `layout="home"`, the launcher's home: a raised card with the request waiting for the customer, if any, and «Nueva consulta», then up to three recent requests and
 *   a way to all of them.
 *
 * Over either, the published incidents and maintenances of the service (ADR-0173 §4), read on opening and every minute while visible; each opens its detail in place of the
 * requests, with «Abrir una consulta». Of an open incident the customer says «Me pasa lo mismo», once. They never hold the requests back, and a reading that fails shows nothing.
 *
 * With no requests yet, both explain how it works in three steps. Events: `tasuke:ticket-selected` ({ ticketId }) when a request is opened,
 * `tasuke:new-ticket-requested` from «Nueva consulta» ({}) and from «Abrir una consulta» ({ bulletinId }), `tasuke:bulletin-opened` ({ bulletinId }) and `tasuke:bulletin-closed` ({}) around the detail of one, `tasuke:all-tickets-requested` ({}) from the home's «Ver todas tus consultas». Parts: `header`,
 * `new-ticket`, `home-card`, `waiting-ticket`, `recent`, `all-tickets`, `ticket-group`, `older-tickets`, `ticket-list`, `ticket`, `ticket-button`, `ticket-number`, `ticket-subject`,
 * `ticket-meta`, `ticket-alias` (the alias of a request opened through a group, ADR-0116), `load-more`, `how-it-works`, `state`, `skeleton`, `tasu`; of the service: `bulletins`, `bulletin-card`, `bulletin-impact`, `bulletin-stage`,
 * `bulletin-title`, `bulletin-components`, `bulletin-text`, `bulletin-open`, `bulletin-line`, `bulletin-resolved`, `bulletin-maintenance`, `bulletin-news`, `bulletin-detail`,
 * `bulletin-back`, `bulletin-since`, `bulletin-timeline`, `bulletin-update`, `bulletin-foot`, `bulletin-request`, `bulletin-affected`, `bulletin-affected-error`, `bulletin-noted`.
 */
export class TasukeMyTickets extends TasukeElement {
  static override styles = [
    theme,
    ...bulletinStyles(),
    css`
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--_space-3);
        flex-wrap: wrap;
        padding: var(--_space-4);
      }
      .head h2 {
        font-size: 1.25rem;
      }
      /* One column that never grows past the panel (reflow at 320 px and at 200% text). */
      .home,
      .home-card,
      .groups,
      .foot {
        grid-template-columns: minmax(0, 1fr);
      }
      .home {
        display: grid;
        gap: var(--_space-4);
        padding: 0 var(--_space-4) var(--_space-4);
      }
      .home-card {
        display: grid;
        gap: var(--_space-3);
        padding: var(--_space-4);
      }
      .home-card .state {
        padding: var(--_space-2) 0;
      }
      /* Over the home and over the list (ADR-0173 §4): the home's first card climbs over the header. */
      .service {
        padding: 0 var(--_space-4) var(--_space-4);
      }
      .service:empty {
        display: none;
      }
      /* The detail of an incident fills the panel, so its way to a request stays at the foot. */
      :host([data-detail]) {
        display: flex;
        flex-direction: column;
        min-height: 100%;
      }
      .wide {
        width: 100%;
        text-align: center;
      }
      .foot .quiet {
        max-width: 100%;
        justify-self: center;
        text-align: center;
      }
      .wide svg {
        width: 1.125rem;
        height: 1.125rem;
      }
      .waiting {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        justify-items: start;
        gap: var(--_space-1);
        width: 100%;
        min-height: var(--_tap);
        padding: var(--_space-3);
        border: 1px solid var(--_line);
        border-radius: var(--_radius-control);
        background: var(--_card);
        text-align: start;
        cursor: pointer;
        transition: background-color 150ms var(--_ease);
      }
      .waiting:hover {
        background: var(--_hover);
      }
      .waiting-hint {
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      .section-title {
        margin-bottom: var(--_space-2);
        font-size: 0.875rem;
        font-weight: 800;
      }
      .groups {
        display: grid;
        gap: var(--_space-4);
        padding: 0 var(--_space-4) var(--_space-4);
      }
      .group h3 {
        margin-bottom: var(--_space-2);
        color: var(--_muted);
        font-size: 0.8125rem;
        font-weight: 800;
      }
      ol {
        display: grid;
        gap: var(--_space-2);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        column-gap: var(--_space-3);
        width: 100%;
        min-height: var(--_tap);
        padding: var(--_space-3);
        border: 1px solid var(--_line);
        border-radius: var(--_radius-card);
        background: var(--_card);
        text-align: start;
        cursor: pointer;
        transition: background-color 150ms var(--_ease);
      }
      .row:hover {
        background: var(--_hover);
      }
      li[data-category='CLOSED'] .row {
        border-style: dashed;
        border-color: var(--_edge);
        background: transparent;
      }
      .number {
        font-family: var(--_font-heading);
        font-weight: 700;
        font-size: 0.875rem;
        font-variant-numeric: tabular-nums lining-nums;
        color: var(--_muted);
        white-space: nowrap;
      }
      /* Large text in a narrow panel leaves it no room for a word: the number goes over it (ADR-0175 §4). */
      .main {
        display: grid;
        flex: 1 1 8em;
        gap: var(--_space-1);
        min-width: 0;
      }
      .subject {
        font-weight: 700;
        overflow-wrap: anywhere;
      }
      .meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--_space-2);
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      .meta:empty {
        display: none;
      }
      .chevron {
        flex: none;
        align-self: center;
        width: 1rem;
        height: 1rem;
        color: var(--_edge);
      }
      .foot {
        display: grid;
        justify-items: center;
        gap: var(--_space-2);
        padding: var(--_space-1) var(--_space-4) var(--_space-3);
      }
      .foot .field-error {
        text-align: center;
      }
      .refresh {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        column-gap: var(--_space-2);
        color: var(--_muted);
        font-size: 0.875rem;
        text-align: center;
      }
      .refresh:empty {
        display: none;
      }
      .groups > .refresh {
        justify-content: flex-start;
        text-align: start;
      }
      .how {
        display: grid;
        gap: var(--_space-3);
        padding: var(--_space-4);
      }
      .how h2 {
        font-size: 1rem;
      }
      .how ol {
        gap: var(--_space-3);
        counter-reset: step;
      }
      .how li {
        display: grid;
        grid-template-columns: 2rem minmax(0, 1fr);
        column-gap: var(--_space-3);
        counter-increment: step;
      }
      .how li::before {
        content: counter(step);
        grid-row: span 2;
        display: grid;
        place-items: center;
        width: 2rem;
        height: 2rem;
        border-radius: 50%;
        background: var(--_status-tint);
        color: var(--_ink);
        font-weight: 800;
      }
      .how span {
        color: var(--_muted);
        font-size: 0.875rem;
      }
    `,
  ];

  static override properties = {
    layout: {},
    state: { state: true },
    headed: { attribute: false },
    openId: { state: true },
  };

  /** `home` for the launcher's home; anything else, or nothing, is the full list. */
  declare layout: string | undefined;
  declare private state: ListState;
  /** Set by the launcher: its header names the view and holds Back, and only its home shows the incidents. */
  declare headed: boolean;
  /** The incident whose detail is open. */
  declare private openId: string | undefined;
  private readonly bulletins = new BulletinFeed(this, () => !this.headed || this.home);
  /** The incident shown in detail, as last read: it stays while open, whatever a later reading brings. */
  private shown: CustomerBulletin | undefined;
  private readonly affecting: Affecting = { mark: (id) => void this.sayAffected(id), stateOf: (id) => this.bulletins.sayingOf(id) };
  /** The latest read of the first page; an older answer is dropped. */
  private request = 0;
  /**
   * Which first page is on screen, bumped each time one replaces it. Older pages continue the first page they were asked from, so a load of them keeps its answer
   * only while that page is still the one shown; a reload that is still reading, or that failed, does not discard it.
   */
  private firstPage = 0;

  constructor() {
    super();
    this.state = { kind: 'loading' };
    this.headed = false;
  }

  /**
   * Loads the first page again (after the host knows something changed, such as a request created elsewhere). The requests on screen stay while it reads, and
   * stay when the read fails, with a polite notice and a way to try again: a reload never swaps them for a skeleton.
   */
  reload(): Promise<void> {
    void this.bulletins.read();
    return this.loadFirstPage();
  }

  /** A new connection starts over: nothing read through another one stays on screen. */
  protected override configured(): void {
    this.state = { kind: 'loading' };
    this.openId = undefined;
    this.shown = undefined;
    this.bulletins.connect(this.api);
    void this.loadFirstPage();
  }

  private async openBulletin(bulletinId: string): Promise<void> {
    this.openId = bulletinId;
    this.toggleAttribute('data-detail', true);
    this.emit<BulletinOpenedDetail>('tasuke:bulletin-opened', { bulletinId });
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>('#bulletin-title')?.focus();
  }

  /** Leaves an incident's detail: focus returns to what opened it, or to «Nueva consulta» when that is gone. */
  async closeBulletin(): Promise<void> {
    const id = this.openId;
    if (id === undefined) return;
    this.openId = undefined;
    this.shown = undefined;
    this.toggleAttribute('data-detail', false);
    this.emit('tasuke:bulletin-closed', {});
    await this.updateComplete;
    this.focusFirst(`[data-bulletin="${CSS.escape(id)}"]`, '[part~="new-ticket"]');
  }

  /**
   * «Me pasa lo mismo». When its button goes, the focus goes to what says it now: the line that thanks them, or the incident as it is by then. Not when the customer moved it meanwhile; a
   * screen reader and Safari press a button without giving it the focus, so where it was before counts as the button.
   */
  private async sayAffected(id: string): Promise<void> {
    const root = this.renderRoot as ShadowRoot;
    const before = root.activeElement;
    if (!(await this.bulletins.sayAffected(id))) return;
    await this.updateComplete;
    const now = root.activeElement;
    if (now === null ? document.activeElement !== document.body : now !== before) return;
    this.focusFirst(`[data-noted="${CSS.escape(id)}"]`, '#bulletin-title', `[data-bulletin="${CSS.escape(id)}"]`, '[part~="new-ticket"]');
  }

  private focusFirst(...selectors: readonly string[]): void {
    for (const selector of selectors) {
      const target = this.renderRoot.querySelector<HTMLElement>(selector);
      if (target !== null) return target.focus();
    }
  }

  /**
   * Show, then revalidate: with requests on screen, or a first page this connection already read (the launcher's count), the view shows them at once and reads
   * the page again quietly; otherwise it shows the skeleton until the page arrives.
   */
  private async loadFirstPage(): Promise<void> {
    const api = this.api;
    if (api === undefined) return;
    const request = ++this.request;
    if (this.state.kind !== 'ready') {
      const known = api.knownFirstPage;
      if (known === undefined) this.state = { kind: 'loading' };
      else this.showFirstPage(known);
    }
    try {
      const page = await api.listMyTickets();
      if (request !== this.request) return;
      this.showFirstPage(page);
    } catch (error) {
      if (request !== this.request) return;
      this.state = this.state.kind === 'ready' ? { ...this.state, refreshFailed: true } : { kind: 'error', key: errorKeyOf(error) };
    }
  }

  private showFirstPage(page: CustomerTicketList): void {
    this.firstPage += 1;
    this.state = readyWith(page);
  }

  /** The notice's «Reintentar»: when it is gone after a good read, focus lands on the first request (or «Nueva consulta»), never on the document. */
  private async retryReload(): Promise<void> {
    await this.loadFirstPage();
    if (this.state.kind !== 'ready' || this.state.refreshFailed) return;
    await this.updateComplete;
    const root = this.renderRoot;
    (root.querySelector<HTMLElement>('[part~="waiting-ticket"], [part~="ticket-button"]') ?? root.querySelector<HTMLElement>('[part~="new-ticket"]'))?.focus();
  }

  private async loadMore(): Promise<void> {
    const api = this.api;
    const state = this.state;
    if (api === undefined || state.kind !== 'ready' || state.nextCursor === null || state.loadingMore) return;
    const firstPage = this.firstPage;
    // What is on screen when the answer arrives, while it still shows the first page this load continues; merged into, never a snapshot from before.
    const current = (): Ready | undefined => (this.state.kind === 'ready' && this.firstPage === firstPage ? this.state : undefined);
    const pressed = (this.renderRoot as ShadowRoot).activeElement?.matches('[part~="load-more"]') === true;
    this.state = { ...state, loadingMore: true, moreError: undefined };
    try {
      const page = await api.listMyTickets(state.nextCursor);
      const now = current();
      if (now === undefined) return;
      // A request listed twice (pages are not a snapshot) is shown once, by its id.
      const seen = new Set([...now.items, ...now.older].map((item) => item.id));
      const added = page.items.filter((item) => !seen.has(item.id));
      this.state = { ...now, older: [...now.older, ...added], nextCursor: page.nextCursor, loadingMore: false, moreError: undefined };
      // Focus stays on «Ver consultas anteriores»; when it is gone (no more pages), it lands on the first request it brought, or, when the page brought only
      // requests already listed, on the last request of the list, so it never falls to the document.
      if (pressed && page.nextCursor === null) {
        await this.updateComplete;
        const target =
          added.length > 0
            ? this.renderRoot.querySelectorAll<HTMLElement>('[part~="older-tickets"] [part~="ticket-button"]')[now.older.length]
            : [...this.renderRoot.querySelectorAll<HTMLElement>('[part~="ticket-button"]')].at(-1);
        target?.focus();
      }
    } catch (error) {
      const now = current();
      if (now !== undefined) this.state = { ...now, loadingMore: false, moreError: errorKeyOf(error) };
    }
  }

  private get home(): boolean {
    return this.layout?.trim().toLowerCase() === 'home';
  }

  override render(): TemplateResult {
    // The announcement goes last and is always there, whatever the view.
    return html`${this.renderView()}${renderNews(this, this.bulletins.fresh)}`;
  }

  private renderView(): TemplateResult {
    if (this.openId !== undefined) this.shown = this.bulletins.items.find((item) => item.id === this.openId) ?? this.shown;
    const shown = this.shown;
    if (this.openId !== undefined && shown !== undefined) {
      const affecting = this.bulletins.items.includes(shown) ? this.affecting : undefined;
      return renderBulletinDetail(this, shown, this.headed, { back: () => void this.closeBulletin(), request: () => this.requestNew(shown.id), affecting });
    }
    const service = !this.headed || this.home ? html`<div class="service">${renderHomeBulletins(this, this.bulletins.items, (id) => void this.openBulletin(id), this.affecting)}</div>` : nothing;
    if (this.home) return html`${service}${this.renderBody()}`;
    return html`
      <div class="head" part="header">
        <h2>${this.t('myTickets.title')}</h2>
        <button type="button" class="action" part="new-ticket" @click=${() => this.requestNew()}>${this.t('myTickets.newTicket')}</button>
      </div>
      ${service}${this.renderBody()}
    `;
  }

  private requestNew(bulletinId?: string): void {
    this.emit<NewTicketRequestedDetail>('tasuke:new-ticket-requested', bulletinId === undefined ? {} : { bulletinId });
  }

  private renderBody(): TemplateResult {
    const state = this.state;
    if (this.api === undefined) return this.inHomeCard(renderState(this, { kind: 'error', textKey: this.configError }));
    switch (state.kind) {
      case 'loading':
        return renderState(this, { kind: 'loading', shape: this.home ? 'home' : 'list' });
      case 'error':
        return this.inHomeCard(renderState(this, { kind: 'error', textKey: state.key, retry: () => void this.loadFirstPage() }));
      case 'ready':
        if (state.items.length === 0) return this.renderEmpty(state);
        return this.home ? this.renderHome(state) : this.renderGroups(state);
    }
  }

  /**
   * On the home, a state sits in the raised card like the home's content: the body climbs over the launcher's header (its `--_overlap`), and only the card covers
   * that band, so a bare state would straddle the header's fill and the ground. The full list shows it as it is.
   */
  private inHomeCard(content: TemplateResult): TemplateResult {
    if (!this.home) return content;
    return html`<div class="home"><section class="card raised home-card" part="home-card">${content}</section></div>`;
  }

  private renderEmpty(state: Ready): TemplateResult {
    const empty = renderState(this, { kind: 'empty', titleKey: 'myTickets.emptyTitle', textKey: 'myTickets.emptyText' });
    if (!this.home) return html`${empty}${this.renderRefresh(state)}${this.renderHowItWorks()}`;
    return html`<div class="home">
      <section class="card raised home-card" part="home-card">${this.withNewTicket(empty)}</section>
      ${this.renderRefresh(state)}${this.renderHowItWorks()}
    </div>`;
  }

  private renderHowItWorks(): TemplateResult {
    return html`<section class="how" part="how-it-works" aria-labelledby="how-title">
      <h2 id="how-title">${this.t('myTickets.howItWorks')}</h2>
      <ol>
        ${HOW_IT_WORKS.map(([title, text]) => html`<li><strong>${this.t(title)}</strong><span>${this.t(text)}</span></li>`)}
      </ol>
    </section>`;
  }

  /** The home card: «Nueva consulta» after its content, and before it under a bulletin (ADR-0173 §4), so that it comes right after and stays in reach. */
  private withNewTicket(content: TemplateResult | typeof nothing): ReadonlyArray<TemplateResult | typeof nothing> {
    return this.bulletins.items.length === 0 ? [content, this.renderNewTicket()] : [this.renderNewTicket(), content];
  }

  private renderNewTicket(): TemplateResult {
    return html`<button type="button" class="action wide" part="new-ticket" @click=${() => this.requestNew()}>${plus('')}${this.t('myTickets.newTicket')}</button>`;
  }

  private renderHome(state: Ready): TemplateResult {
    const items = state.items;
    const waiting = items.find((item) => item.statusCategory === 'WAITING_CUSTOMER');
    const recent = items.filter((item) => item !== waiting).slice(0, RECENT);
    return html`<div class="home">
      <section class="card raised home-card" part="home-card">${this.withNewTicket(waiting === undefined ? nothing : this.renderWaiting(waiting))}</section>
      ${recent.length === 0
        ? nothing
        : html`<section part="recent" aria-labelledby="recent-title">
            <h2 id="recent-title" class="section-title">${this.t('myTickets.recent')}</h2>
            <ol part="ticket-list" aria-labelledby="recent-title">${recent.map((item) => this.renderRow(item))}</ol>
          </section>`}
      <div class="foot">
        ${this.renderRefresh(state)}
        <button type="button" class="quiet" part="all-tickets" @click=${() => this.emit('tasuke:all-tickets-requested', {})}>${this.t('myTickets.all')}</button>
      </div>
    </div>`;
  }

  /** The request that asks something of the customer, first and on its own (ADR-0107 point 6). */
  private renderWaiting(item: CustomerTicketListItem): TemplateResult {
    return html`<button type="button" class="waiting" part="waiting-ticket" @click=${() => this.select(item)}>
      ${renderStatus(this, item.statusCategory)}
      <span class="subject" part="ticket-subject">${this.subjectOf(item)}</span>
      <span class="meta"><span class="number" part="ticket-number">${item.number}</span>${renderAlias(item)}<time datetime=${item.createdAt}>${formatShortDay(item.createdAt, this.language, new Date())}</time></span>
      <span class="waiting-hint">${this.t('myTickets.waitingHint')}</span>
    </button>`;
  }

  private renderGroups(state: Ready): TemplateResult {
    const groups = GROUPS.map((group) => [group, state.items.filter((item) => groupOf(item.statusCategory) === group)] as const).filter(([, items]) => items.length > 0);
    return html`
      <div class="groups">
        ${this.renderRefresh(state)}
        ${groups.map(
          ([group, items]) => html`<section class="group" part="ticket-group">
            <h3 id=${`group-${group}`}>${this.t(`myTickets.groups.${group}`)}</h3>
            <ol part="ticket-list" aria-labelledby=${`group-${group}`}>${items.map((item) => this.renderRow(item))}</ol>
          </section>`,
        )}
        ${state.older.length === 0
          ? nothing
          : html`<section class="group" part="older-tickets">
              <h3 id="group-older">${this.t('myTickets.older')}</h3>
              <ol part="ticket-list" aria-labelledby="group-older">${state.older.map((item) => this.renderRow(item))}</ol>
            </section>`}
      </div>
      ${this.renderFoot(state)}
    `;
  }

  private subjectOf(item: CustomerTicketListItem): string {
    // ADR-0043: the customer's own subject names the request (the opening day when it is empty).
    return item.subject.trim() === '' ? this.t('myTickets.untitled', { date: formatDay(item.createdAt, this.language) }) : item.subject;
  }

  private select(item: CustomerTicketListItem): void {
    this.emit<TicketSelectedDetail>('tasuke:ticket-selected', { ticketId: item.id });
  }

  private renderRow(item: CustomerTicketListItem): TemplateResult {
    const originKey = item.origin === null ? undefined : ORIGIN_KEYS[item.origin.kind];
    // ADR-0043: then the label of its status category and the day it was opened; a solved one also says when it was solved (ADR-0107 point 15).
    return html`<li part="ticket" data-category=${item.statusCategory}>
      <button type="button" class="row" part="ticket-button" @click=${() => this.select(item)}>
        <span class="number" part="ticket-number">${item.number}</span>
        <span class="main">
          <span class="subject" part="ticket-subject">${this.subjectOf(item)}</span>
          <span class="meta" part="ticket-meta"
            >${renderAlias(item)}${renderStatus(this, item.statusCategory)}<time class="day" datetime=${item.createdAt}>${formatShortDay(item.createdAt, this.language, new Date())}</time>${renderSolvedOn(this, item, 'myTickets.solvedOn')}${originKey === undefined ? nothing : html`<span>${this.t(originKey)}</span>`}</span
          >
        </span>
        ${chevron('chevron')}
      </button>
    </li>`;
  }

  /**
   * The notice of a failed quiet reload (R3-001): one line under the home card, or above the groups, that leaves the requests where they are. The live region is
   * always in place, so the notice is announced politely when it appears; empty, it takes no room.
   */
  private renderRefresh(state: Ready): TemplateResult {
    return html`<p class="refresh" part="refresh-notice" role="status">${state.refreshFailed
      ? html`<span>${this.t('myTickets.refreshFailed')}</span><button type="button" class="quiet" part="refresh-retry" @click=${() => void this.retryReload()}>${this.t('common.retry')}</button>`
      : nothing}</p>`;
  }

  private renderFoot(state: Ready): TemplateResult | typeof nothing {
    if (state.nextCursor === null && state.moreError === undefined) return nothing;
    return html`<div class="foot">
      ${state.moreError === undefined ? nothing : html`<p class="field-error" role="alert">${this.t(state.moreError)}</p>`}
      ${state.nextCursor === null
        ? nothing
        : html`<button type="button" class="quiet" part="load-more" aria-disabled=${state.loadingMore ? 'true' : 'false'} @click=${() => void this.loadMore()}>
            ${state.loadingMore ? this.t('myTickets.loadingMore') : this.t('myTickets.loadMore')}
          </button>`}
    </div>`;
  }
}

customElements.define('tasuke-my-tickets', TasukeMyTickets);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-my-tickets': TasukeMyTickets;
  }
}

/** ADR-0116 §8 and §12: the alias a request was opened with through a group's widget, as it was labelled then; nothing for any other request. */
function renderAlias(item: CustomerTicketListItem): TemplateResult | typeof nothing {
  const label = item.aliasLabel?.trim();
  return label === undefined || label === '' ? nothing : html`<span class="alias" part="ticket-alias">${label}</span>`;
}
