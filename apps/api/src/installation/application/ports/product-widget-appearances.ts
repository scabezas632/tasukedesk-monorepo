import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';

/**
 * One product of the organization, or one of its product groups (ADR-0116 §5), and its own widget options, over its own brand when it has one (ADR-0163 §3; empty: it inherits everything). For a group,
 * `productId` and `productName` carry the group's id and name. Its name is configuration, not personal data.
 */
export interface ProductWidgetAppearanceRow {
  readonly productId: string;
  readonly productName: string;
  readonly options: WidgetAppearanceOptions;
}

/**
 * Asked of the products context (ADR-0107 §22): the own widget options of every product of the organization of the request, active or not (a product turned off
 * can come back), and of every product group (ADR-0116 §5: a group's widget inherits the organization's appearance too), so a change of the organization's appearance is checked against each of them before it is saved. Installation never reads the products itself.
 */
export interface ProductWidgetAppearances {
  all(): Promise<readonly ProductWidgetAppearanceRow[]>;
}
