import type { AgentMe, TicketsListParams } from '@tasuke/sdk';
import { PAGE_SIZE } from './ticket-query';

/** Contacts on one page of the directory (ADR-0057). */
export const CONTACT_PAGE_SIZE = 30;
/** What the API takes as the text of a search (docs/04): longer text is refused, so the field stops there. */
export const MAX_CONTACT_SEARCH_LENGTH = 100;
/** How long the field waits after the last key before it searches. */
export const SEARCH_DEBOUNCE_MS = 300;

/** What the directory is asked for: the text typed (maybe nothing), and a product and a company to narrow it. */
export interface ContactFilters {
  readonly q: string;
  readonly productId?: string;
  readonly companyId?: string;
}

/** The text of a search as the API compares it: trimmed and in NFC; nothing but spaces is no search. */
export function cleanSearch(text: string): string | undefined {
  const value = text.trim().normalize('NFC');
  return value === '' ? undefined : value;
}

interface Paging {
  readonly limit: number;
  readonly productId?: string;
  readonly companyId?: string;
  readonly cursor?: string;
}

export type ContactsRequest =
  | { readonly url: '/api/contacts'; readonly options: { readonly query: Paging } }
  | { readonly url: '/api/contacts/search'; readonly options: { readonly method: 'POST'; readonly body: Paging & { readonly q: string } } };

/**
 * The call for a page of the directory. Without text it is a plain read; with text it is a search whose text travels in the body of a POST, never in an address (ADR-0057, docs/04: no
 * personal data in a URL, where proxies, logs and the browser's history would keep it). The BFF route is a POST for the same reason.
 */
export function contactsRequest(filters: ContactFilters, cursor?: string): ContactsRequest {
  const paging: Paging = {
    limit: CONTACT_PAGE_SIZE,
    ...(filters.productId === undefined ? {} : { productId: filters.productId }),
    ...(filters.companyId === undefined ? {} : { companyId: filters.companyId }),
    ...(cursor === undefined ? {} : { cursor }),
  };
  const q = cleanSearch(filters.q);
  return q === undefined ? { url: '/api/contacts', options: { query: paging } } : { url: '/api/contacts/search', options: { method: 'POST', body: { q, ...paging } } };
}

/** The history of a contact: the ticket list with one more filter, in every product the agent reaches; the API decides which tickets each agent may read (ADR-0057 §4). */
export function historyQuery(contactId: string, cursor?: string): TicketsListParams {
  return { contactId, sort: 'newest', limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) };
}

/** The products whose contacts the agent may see: those they have a role in (ADR-0057 §2: the platform mark alone shows none), in the order given. */
export function memberProducts<T extends { readonly id: string }>(agent: Pick<AgentMe, 'memberships'>, products: readonly T[]): T[] {
  const mine = new Set(agent.memberships.map((membership) => membership.productId));
  return products.filter((product) => mine.has(product.id));
}

/** A call that waits until no new one came for `ms`, then runs once with the last arguments. */
export function createDebounce<A extends unknown[]>(run: (...args: A) => void, ms: number): { call: (...args: A) => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    call: (...args: A): void => {
      cancel();
      timer = setTimeout(() => {
        timer = undefined;
        run(...args);
      }, ms);
    },
    cancel,
  };
}
