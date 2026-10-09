import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { CustomerTicketListItem } from '@tasuke/sdk';
import { errorKeyOf } from '../api/error-copy.js';
import { formatDay, formatShortDay } from '../format/dates.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { chevron } from './icons.js';
import { renderState } from './state-view.js';
import { renderStatus } from './status-label.js';
import { TasukeElement } from './tasuke-element.js';

/** Detail of `tasuke:ticket-selected`: the customer opened one of their requests. */
export interface TicketSelectedDetail {
  readonly ticketId: string;
}

type ListState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly key: MessageKey }
  | {
      readonly kind: 'ready';
      readonly items: readonly CustomerTicketListItem[];
      readonly nextCursor: string | null;
      readonly loadingMore: boolean;
      readonly moreError: MessageKey | undefined;
    };

const ORIGIN_KEYS: Readonly<Record<string, MessageKey>> = { FOLLOW_UP: 'myTickets.followUp', SPLIT: 'myTickets.split' };

/**
 * «Mis consultas»: the customer's requests in this product, newest first, as a spine list: the ticket number in a fixed
 * tabular column, then what each request is. Older pages load on request with the API's cursor.
 *
 * Events: `tasuke:ticket-selected` ({ ticketId }) when a request is opened, `tasuke:new-ticket-requested` ({}) from
 * «Nueva consulta». Parts: `header`, `new-ticket`, `ticket-list`, `ticket`, `ticket-button`, `ticket-number`,
 * `ticket-subject`, `ticket-meta`, `load-more`, `state`, `tasu`.
 */
export class TasukeMyTickets extends TasukeElement {
  static override styles = [
    theme,
    css`
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--_space-3);
        flex-wrap: wrap;
        padding: var(--_space-4);
        border-bottom: 1px solid var(--_line);
      }
      .head h2 {
        font-size: 1.25rem;
      }
      ol {
        display: grid;
        grid-template-columns: [number] max-content [main] minmax(0, 1fr) [chevron] auto;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      li {
        display: grid;
        grid-column: 1 / -1;
        grid-template-columns: subgrid;
        border-bottom: 1px solid var(--_line);
      }
      .row {
        display: grid;
        grid-column: 1 / -1;
        grid-template-columns: subgrid;
        align-items: baseline;
        column-gap: var(--_space-4);
        width: 100%;
        min-height: var(--_tap);
        padding: var(--_space-3) var(--_space-4);
        border: 0;
        background: none;
        text-align: start;
        cursor: pointer;
        transition: background-color 150ms var(--_ease);
      }
      .row:hover {
        background: var(--_hover);
      }
      .row:focus-visible {
        outline-offset: -3px;
      }
      .number {
        font-family: var(--_font-heading);
        font-weight: 700;
        font-size: 0.875rem;
        font-variant-numeric: tabular-nums lining-nums;
        color: var(--_muted);
        white-space: nowrap;
      }
      .main {
        display: grid;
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
        align-self: center;
        width: 1rem;
        height: 1rem;
        color: var(--_line-strong);
      }
      .foot {
        display: grid;
        justify-items: center;
        gap: var(--_space-2);
        padding: var(--_space-3) var(--_space-4);
      }
      .foot .field-error {
        text-align: center;
      }
    `,
  ];

  static override properties = {
    state: { state: true },
  };

  declare private state: ListState;
  private request = 0;

  constructor() {
    super();
    this.state = { kind: 'loading' };
  }

  /** Loads the first page again (after the host knows something changed, such as a request created elsewhere). */
  reload(): Promise<void> {
    return this.loadFirstPage();
  }

  protected override configured(): void {
    void this.loadFirstPage();
  }

  private async loadFirstPage(): Promise<void> {
    const api = this.api;
    if (api === undefined) return;
    const request = ++this.request;
    this.state = { kind: 'loading' };
    try {
      const page = await api.listMyTickets();
      if (request !== this.request) return;
      this.state = { kind: 'ready', items: page.items, nextCursor: page.nextCursor, loadingMore: false, moreError: undefined };
    } catch (error) {
      if (request === this.request) this.state = { kind: 'error', key: errorKeyOf(error) };
    }
  }

  private async loadMore(): Promise<void> {
    const api = this.api;
    const state = this.state;
    if (api === undefined || state.kind !== 'ready' || state.nextCursor === null || state.loadingMore) return;
    const request = this.request;
    this.state = { ...state, loadingMore: true, moreError: undefined };
    try {
      const page = await api.listMyTickets(state.nextCursor);
      if (request !== this.request) return;
      // A request listed twice (pages are not a snapshot) is shown once, by its id.
      const seen = new Set(state.items.map((item) => item.id));
      this.state = { kind: 'ready', items: [...state.items, ...page.items.filter((item) => !seen.has(item.id))], nextCursor: page.nextCursor, loadingMore: false, moreError: undefined };
    } catch (error) {
      if (request === this.request) this.state = { ...state, loadingMore: false, moreError: errorKeyOf(error) };
    }
  }

  override render(): TemplateResult {
    return html`
      <div class="head" part="header">
        <h2>${this.t('myTickets.title')}</h2>
        <button type="button" class="action" part="new-ticket" @click=${() => this.emit('tasuke:new-ticket-requested', {})}>${this.t('myTickets.newTicket')}</button>
      </div>
      ${this.renderBody()}
    `;
  }

  private renderBody(): TemplateResult {
    const state = this.state;
    if (this.api === undefined) return renderState(this, { kind: 'error', textKey: 'errors.CONFIG' });
    switch (state.kind) {
      case 'loading':
        return renderState(this, { kind: 'loading' });
      case 'error':
        return renderState(this, { kind: 'error', textKey: state.key, retry: () => void this.loadFirstPage() });
      case 'ready':
        if (state.items.length === 0) return renderState(this, { kind: 'empty', titleKey: 'myTickets.emptyTitle', textKey: 'myTickets.emptyText' });
        return html`
          <ol part="ticket-list" aria-label=${this.t('myTickets.listLabel')}>
            ${state.items.map((item) => this.renderRow(item))}
          </ol>
          ${this.renderFoot(state)}
        `;
    }
  }

  private renderRow(item: CustomerTicketListItem): TemplateResult {
    const day = formatDay(item.createdAt, this.language);
    const originKey = item.origin === null ? undefined : ORIGIN_KEYS[item.origin.kind];
    // ADR-0043: the customer's own subject names the request (the opening day when it is empty), then the label of its status category and the day it was opened.
    const subject = item.subject.trim() === '' ? this.t('myTickets.untitled', { date: day }) : item.subject;
    return html`<li part="ticket">
      <button type="button" class="row" part="ticket-button" @click=${() => this.emit<TicketSelectedDetail>('tasuke:ticket-selected', { ticketId: item.id })}>
        <span class="number" part="ticket-number">${item.number}</span>
        <span class="main">
          <span class="subject" part="ticket-subject">${subject}</span>
          <span class="meta" part="ticket-meta"
            >${renderStatus(this, item.statusCategory)}<time class="day" datetime=${item.createdAt}>${formatShortDay(item.createdAt, this.language, new Date())}</time>${originKey === undefined ? nothing : html`<span>${this.t(originKey)}</span>`}</span
          >
        </span>
        ${chevron('chevron')}
      </button>
    </li>`;
  }

  private renderFoot(state: Extract<ListState, { kind: 'ready' }>): TemplateResult | typeof nothing {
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
