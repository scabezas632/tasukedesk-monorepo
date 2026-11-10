import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';

/** One product of the organization and its own widget options (empty: it inherits everything). Its name is configuration, not personal data. */
export interface ProductWidgetAppearanceRow {
  readonly productId: string;
  readonly productName: string;
  readonly options: WidgetAppearanceOptions;
}

/**
 * Asked of the products context (ADR-0107 §22): the own widget options of every product of the organization of the request, active or not (a product turned off
 * can come back), so a change of the organization's appearance is checked against each of them before it is saved. Installation never reads the products itself.
 */
export interface ProductWidgetAppearances {
  all(): Promise<readonly ProductWidgetAppearanceRow[]>;
}
