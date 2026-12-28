import { inject } from 'vue';
import type { ComputedRef, InjectionKey } from 'vue';
import type { ProductGroup } from '@tasuke/sdk';
import type { ConfigAction, ConfigOutcome } from '../../utils/config-actions';

/**
 * What the page of a product group (ADR-0116) gives the tab under it: the group it read once, the address of its BFF routes and how to send an action. Only
 * `ProductGroupScope` provides it, from a group already loaded, so `group` is never empty inside a tab.
 */
export interface ProductGroupContext {
  readonly group: ComputedRef<ProductGroup>;
  /** The BFF address of the group, or of a route under it (`/topics`, `/widget-appearance`...). */
  readonly address: (path?: string) => string;
  /** Sends an action and reads the group again, plus what the tab names in `alsoRefresh`. */
  readonly submit: (action: ConfigAction, alsoRefresh?: () => Promise<unknown>) => Promise<ConfigOutcome>;
}

export const PRODUCT_GROUP_CONTEXT: InjectionKey<ProductGroupContext> = Symbol('product-group');

export function useProductGroup(): ProductGroupContext {
  const context = inject(PRODUCT_GROUP_CONTEXT);
  if (context === undefined) throw new Error('A product group tab is shown only inside the page of its group');
  return context;
}

/** The tabs of the page of a group, one address each (ADR-0116, T16d). */
export const PRODUCT_GROUP_TABS = [
  { id: 'aliases', path: '', labelKey: 'platform.productGroups.tabs.aliases' },
  { id: 'identity', path: '/identity', labelKey: 'platform.productGroups.tabs.identity' },
  { id: 'appearance', path: '/appearance', labelKey: 'platform.productGroups.tabs.appearance' },
  { id: 'portal', path: '/portal', labelKey: 'platform.productGroups.tabs.portal' },
] as const;
export type ProductGroupTabId = (typeof PRODUCT_GROUP_TABS)[number]['id'];
