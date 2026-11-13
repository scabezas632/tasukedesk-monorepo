import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { CustomerTicketListItemStatusCategory } from '@tasuke/sdk';
import { formatShortDay } from '../format/dates.js';
import { clock } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';

/**
 * The status of a request as the customer reads it (ADR-0043): a fixed label for the CATEGORY of its status, in a small outlined tag with a neutral tint. The one
 * exception is WAITING_CUSTOMER, the only status that asks something of the customer (ADR-0107 point 3): it sits on a tint of the accent with a clock, and its words
 * still say it. A closed request is told apart by a dashed edge as well as by its word, never by colour alone.
 */
export function renderStatus(element: TasukeElement, category: CustomerTicketListItemStatusCategory): TemplateResult {
  // `status-<category>` lets a host style one category through `::part(status-waiting-customer)`; `::part()` takes no attribute selector.
  const partOfCategory = `status-${category.toLowerCase().replace(/_/g, '-')}`;
  return html`<span class="status" part="status ${partOfCategory}" data-category=${category}>${category === 'WAITING_CUSTOMER' ? clock('clock') : nothing}${element.t(`status.${category}`)}</span>`;
}

/**
 * ADR-0107 point 15: «Resuelta el 24 oct», when a solved request was solved. Only for a SOLVED request, and only when the API sent a date the widget can read:
 * an older API sends none (the field is optional), and then the label alone says it is solved. The value is checked here, as `appearance.ts` checks optional
 * fields, because the widget may face an API older or newer than the SDK it was built with.
 */
export function renderSolvedOn(
  element: TasukeElement,
  view: { readonly statusCategory: string; readonly solvedAt?: unknown },
  key: 'thread.solvedOn' | 'myTickets.solvedOn',
): TemplateResult | typeof nothing {
  const { solvedAt } = view;
  if (view.statusCategory !== 'SOLVED' || typeof solvedAt !== 'string' || Number.isNaN(new Date(solvedAt).getTime())) return nothing;
  return html`<time class="solved-on" part="solved-on" datetime=${solvedAt}>${element.t(key, { date: formatShortDay(solvedAt, element.language, new Date()) })}</time>`;
}
