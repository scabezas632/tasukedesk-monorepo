import type { TasuCategory } from '../../../shared/kernel/widget-appearance.js';

/** Asked of the installation context (ADR-0185 §3): the category of Tasu in the brand of the organization of the request, `general` while it chose none. */
export interface OrganizationTasuReader {
  category(): Promise<TasuCategory>;
}
