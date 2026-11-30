import type { LinearConnectionState, LinearProductLinkSummary } from '@tasuke/sdk';

/**
 * Where the organization's Linear connection stands (ADR-0124 §1), the word its card says: the installation has no Linear app (`LINEAR_OAUTH_CLIENT_*`), the
 * organization never connected (or disconnected), it is connected, or Linear revoked the grant and an administrator authorizes again. A connection is shown
 * whatever the installation says now, so it can still be disconnected.
 */
export type LinearConnectionStanding = 'notConfigured' | 'disconnected' | 'connected' | 'revoked';

export function connectionStanding(state: LinearConnectionState): LinearConnectionStanding {
  if (state.connection !== null) return state.connection.status === 'REVOKED' ? 'revoked' : 'connected';
  return state.configured ? 'disconnected' : 'notConfigured';
}

/** What Linear sent back to the callback page: a code to finish the connection with, or why there is none, as a problem code the panel says. */
export type LinearCallbackAnswer = { readonly kind: 'SUBMIT'; readonly state: string; readonly code: string } | { readonly kind: 'FAILED'; readonly code: string };

/** RFC 6749 §4.1.2.1: the administrator refused the consent; any other error of Linear is a failed connection. */
export function linearCallbackAnswerOf(query: Readonly<Record<string, unknown>>): LinearCallbackAnswer {
  const error = query['error'];
  if (error !== undefined) return { kind: 'FAILED', code: error === 'access_denied' ? 'LINEAR_CONSENT_DENIED' : 'LINEAR_CONNECTION_FAILED' };
  const [state, code] = [query['state'], query['code']];
  if (typeof state !== 'string' || typeof code !== 'string' || state === '' || code === '') return { kind: 'FAILED', code: 'LINEAR_CONNECTION_FAILED' };
  return { kind: 'SUBMIT', state, code };
}

interface PathStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const RETURN_KEY = 'tasuke.linear-connect.return';
/** The organization's «Linear» page. */
export const LINEAR_ORGANIZATION_PAGE = '/platform/linear';
const isPanelPath = (path: string): boolean => path.startsWith('/') && !path.startsWith('//') && !path.includes('\\');

/** Where Linear's return should take the administrator back to (the screen that started the connection), kept in the tab only. */
export function rememberLinearReturn(store: PathStore, path: string): void {
  try {
    if (isPanelPath(path)) store.setItem(RETURN_KEY, path);
    else store.removeItem(RETURN_KEY);
  } catch {
    // No storage (a private window): the organization page will do.
  }
}

/** The screen that started the connection, once; the organization's «Linear» page when it is not known. Never another site. */
export function takeLinearReturn(store: PathStore): string {
  try {
    const path = store.getItem(RETURN_KEY);
    store.removeItem(RETURN_KEY);
    return path !== null && isPanelPath(path) ? path : LINEAR_ORGANIZATION_PAGE;
  } catch {
    return LINEAR_ORGANIZATION_PAGE;
  }
}

export interface LinkedProductRow {
  readonly productId: string;
  readonly productName: string;
  /** The product's link, or `null` while it has none. */
  readonly link: LinearProductLinkSummary | null;
}

const byName = (a: LinkedProductRow, b: LinkedProductRow): number => a.productName.localeCompare(b.productName);

/**
 * The rows of the organization page's table: every product of the organization, the linked ones first, each group by name. A link of a product the catalog
 * does not list (deleted meanwhile) keeps its row, named by its id, so nothing the API answers is hidden.
 */
export function linkedProductRows(products: ReadonlyArray<{ readonly id: string; readonly name: string }>, links: readonly LinearProductLinkSummary[]): LinkedProductRow[] {
  const linkOf = new Map(links.map((link) => [link.productId, link]));
  const named = new Set(products.map((product) => product.id));
  const rows: LinkedProductRow[] = [
    ...products.map((product) => ({ productId: product.id, productName: product.name, link: linkOf.get(product.id) ?? null })),
    ...links.filter((link) => !named.has(link.productId)).map((link) => ({ productId: link.productId, productName: link.productId, link })),
  ];
  return [...rows.filter((row) => row.link !== null).sort(byName), ...rows.filter((row) => row.link === null).sort(byName)];
}
