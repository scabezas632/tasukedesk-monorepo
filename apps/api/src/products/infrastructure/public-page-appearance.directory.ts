import type { AppLogger } from '../../shared/application/app-logger.js';
import { NestAppLogger } from '../../shared/infrastructure/nest-app-logger.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearanceDirectory } from '../../ticketing/application/ports/public-page-appearance.directory.js';
import type { GetPublicWidgetAppearance } from '../application/public-widget-appearance.js';
import type { WidgetLogoUrls } from './http/widget-logo-urls.js';

/**
 * Implements the ticketing port `PublicPageAppearanceDirectory` (ADR-0145 §6) over the public read of the widget (ADR-0107 §18): a page wears the brand of
 * the product (ADR-0163 §2), never what its widget replaced, and its logos load from the same addresses. A product whose widget answers nothing (inactive) gets the default look,
 * and so does one whose look cannot be read: it is decoration, and the customer came for the form.
 */
export class ProductsPublicPageAppearanceDirectory implements PublicPageAppearanceDirectory {
  constructor(
    private readonly appearances: GetPublicWidgetAppearance,
    private readonly urls: WidgetLogoUrls,
    private readonly logger: AppLogger = new NestAppLogger(ProductsPublicPageAppearanceDirectory.name),
  ) {}

  async appearanceOf(productId: string): Promise<PublicPageAppearance> {
    try {
      return await this.read(productId);
    } catch (error) {
      this.logger.warn('public_page_appearance_unavailable', { productId, code: error instanceof Error ? error.name : 'UNKNOWN' });
      return DEFAULT_PUBLIC_PAGE_APPEARANCE;
    }
  }

  private async read(productId: string): Promise<PublicPageAppearance> {
    const found = await this.appearances.execute({ productKey: productId });
    if (found.isErr()) return DEFAULT_PUBLIC_PAGE_APPEARANCE;
    const { ownerId, brand: { colors, radius, logo }, resolved: { theme } } = found.unwrap(); // the theme is a surface's: the widget's until the pages have their own (ADR-0163 §5)
    return { colors, radius, theme, logo: { light: this.urls.urlOf(ownerId, logo.light), dark: this.urls.urlOf(ownerId, logo.dark) } };
  }
}
