import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';

/** Application port, implemented by the products context: the look of the public pages of a product; the default one when its widget has none to show. */
export interface PublicPageAppearanceDirectory {
  appearanceOf(productId: string): Promise<PublicPageAppearance>;
}
