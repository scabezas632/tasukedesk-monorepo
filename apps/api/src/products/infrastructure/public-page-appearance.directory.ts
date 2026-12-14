import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../ticketing/application/ports/public-page-appearance.directory.js';
import type { PublicPageAppearance, PublicPageAppearanceDirectory } from '../../ticketing/application/ports/public-page-appearance.directory.js';
import type { GetPublicWidgetAppearance } from '../application/public-widget-appearance.js';
import type { WidgetLogoUrls } from './http/widget-logo-urls.js';

/**
 * Implements the ticketing port `PublicPageAppearanceDirectory` (ADR-0145 §6) over the public read of the widget (ADR-0107 §18): a page shows nothing the widget does not
 * show already, and its logos load from the same addresses. A product whose widget answers nothing (inactive) gets the default look.
 */
export class ProductsPublicPageAppearanceDirectory implements PublicPageAppearanceDirectory {
  constructor(
    private readonly appearances: GetPublicWidgetAppearance,
    private readonly urls: WidgetLogoUrls,
  ) {}

  async appearanceOf(productId: string): Promise<PublicPageAppearance> {
    const found = await this.appearances.execute({ productKey: productId });
    if (found.isErr()) return DEFAULT_PUBLIC_PAGE_APPEARANCE;
    const { ownerId, resolved: { colors, radius, theme, logo } } = found.unwrap();
    return { colors, radius, theme, logo: { light: this.urls.urlOf(ownerId, logo.light), dark: this.urls.urlOf(ownerId, logo.dark) } };
  }
}
