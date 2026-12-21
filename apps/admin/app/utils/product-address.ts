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

/**
 * The product to change to for the record on screen (a ticket, an escalation): its own, when it is another product of the agent. A link to a record names no product, and the people,
 * teams, topics and statuses on offer are those of the product in use. `undefined` when there is nothing to change: it is the one in use, or one the agent does not have, which
 * chosen would fall back to their first product.
 */
export function productToFollow(products: ReadonlyArray<Pick<ProductRef, 'id'>>, inUse: string | undefined, ofRecord: string): string | undefined {
  return ofRecord !== inUse && products.some((product) => product.id === ofRecord) ? ofRecord : undefined;
}

/** An address of the panel, as much of it as says which record is open. */
export interface PanelAddress<T> {
  readonly path: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly query: Readonly<Record<string, T>>;
}

/** What of the address of a record says how its list is shown (Tabla or Kanban, «Ampliar») and not what is in it: it holds for any product. */
const SHOWN_AS = ['layout', 'full'] as const;
const OPEN_ESCALATION = /^\/escalations\/[^/]+$/;

/** The list of the record an address opens: the view of a ticket, or the queue of an escalation. A record of no single product (a contact, a company, a ticket in triage) has none here. */
function listPathOf({ path, params }: PanelAddress<unknown>): string | undefined {
  if (isView(params.view) && typeof params.id === 'string' && params.id !== '') return `/${params.view}`;
  return OPEN_ESCALATION.test(path) ? '/escalations' : undefined;
}

/**
 * The list the open ticket or escalation goes back to when the agent chooses another product: the one it was opened from, shown the same way. The filters stay behind, since topics,
 * teams, tags and people belong to a product. `undefined` when no record of a product is open.
 */
export function listOfOpenRecord<T>(address: PanelAddress<T>): { path: string; query: Record<string, T> } | undefined {
  const path = listPathOf(address);
  if (path === undefined) return undefined;
  return { path, query: Object.fromEntries(Object.entries(address.query).filter(([key]) => (SHOWN_AS as readonly string[]).includes(key))) };
}
