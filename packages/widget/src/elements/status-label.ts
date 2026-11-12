import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { CustomerTicketListItemStatusCategory } from '@tasuke/sdk';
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
