import type { AgentMe } from '@tasuke/sdk';

/** The views of the queue; each is a route (`/inbox`, `/assigned`, ...). */
export const VIEWS = ['inbox', 'assigned', 'unassigned', 'discarded'] as const;
export type View = (typeof VIEWS)[number];
export const isView = (value: unknown): value is View => typeof value === 'string' && (VIEWS as readonly string[]).includes(value);

export interface NavItem {
  readonly id: string;
  readonly labelKey: string;
  /** False while the screen is not built: the rail names it, as plain text, and does not link to a page that is not there. */
  readonly available: boolean;
}

const items = (section: 'product' | 'platform', ids: readonly string[]): NavItem[] => ids.map((id) => ({ id, labelKey: `shell.${section}.${id}`, available: false }));

/** The sections that depend on role. The queue is for everyone; the API still decides what each screen may do (the UI hides what the API forbids). */
export function navigation(me: AgentMe, productId: string | undefined): { readonly product: NavItem[] | null; readonly platform: NavItem[] | null } {
  const administersProduct = productId !== undefined && me.memberships.some((membership) => membership.productId === productId && membership.role === 'PRODUCT_ADMIN');
  return {
    product: administersProduct ? items('product', ['teams', 'statuses', 'workflow', 'topics', 'identity']) : null,
    platform: me.platformAdmin ? items('platform', ['products', 'agents', 'apiKeys', 'companies']) : null,
  };
}

export interface ProductRef {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
}

/** The product in use: the last one the agent chose if they still have it, else the first, else none. */
export function pickProduct(products: readonly ProductRef[], preferredId: string | undefined): string | undefined {
  return products.find((product) => product.id === preferredId)?.id ?? products[0]?.id;
}

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Finds products by name or prefix, ignoring case and accents. */
export function searchProducts<T extends ProductRef>(products: readonly T[], query: string): T[] {
  const needle = plain(query.trim());
  return needle === '' ? [...products] : products.filter((product) => plain(product.name).includes(needle) || plain(product.prefix).includes(needle));
}
