import { isView, pickProduct } from './navigation';
import type { ProductRef } from './navigation';

/**
 * ADR-0074 §2: a link from outside the panel (the Slack Home) names the product its ticket, escalation or queue belongs to with `?product=<id>`, so it does not
 * open in whichever product the agent had in use. The parameter is read once and dropped; a product the agent does not have is ignored.
 */
export const PRODUCT_PARAMETER = 'product';

/** The product the address names: its first non-empty value, if any. */
export function requestedProduct(query: Readonly<Record<string, unknown>>): string | undefined {
  const value = query[PRODUCT_PARAMETER];
  const first: unknown = Array.isArray(value) ? (value as readonly unknown[])[0] : value;
  return typeof first === 'string' && first !== '' ? first : undefined;
}

/** The same address without the product it named: every other parameter stays as it is. */
export function withoutRequestedProduct<T>(query: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(query).filter(([key]) => key !== PRODUCT_PARAMETER));
}

/** The product in use: the one the address names when the agent has it, else the one they chose last if they still have it, else the first, else none. */
export function productInUse(products: readonly ProductRef[], preferredId: string | undefined, requestedId: string | undefined): string | undefined {
  const requested = products.some((product) => product.id === requestedId) ? requestedId : undefined;
  return pickProduct(products, requested ?? preferredId);
}

/** What of the address of a ticket says how the queue is shown (Tabla or Kanban, «Ampliar») and not what is in it: it holds for any product. */
const SHOWN_AS = ['layout', 'full'] as const;

/**
 * The list the open ticket goes back to when the agent chooses another product: the view it was opened from, shown the same way. The filters stay behind, since topics, teams, tags
 * and people belong to a product. `undefined` when no ticket is open.
 */
export function listOfOpenTicket<T>(address: { readonly params: Readonly<Record<string, unknown>>; readonly query: Readonly<Record<string, T>> }): { path: string; query: Record<string, T> } | undefined {
  const { view, id } = address.params;
  if (!isView(view) || typeof id !== 'string' || id === '') return undefined;
  return { path: `/${view}`, query: Object.fromEntries(Object.entries(address.query).filter(([key]) => (SHOWN_AS as readonly string[]).includes(key))) };
}
