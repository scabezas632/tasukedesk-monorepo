import type { StatusPageAppearanceDirectory } from '../../bulletins/application/ports/status-page-appearance.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import { NestAppLogger } from '../../shared/infrastructure/nest-app-logger.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import type { OrganizationWidgetAppearanceReader } from '../application/product-widget-appearance.js';
import { organizationPublicPagesOf } from '../application/public-widget-appearance.js';
import { WidgetLogoUrls } from './http/widget-logo-urls.js';

/**
 * Implements the bulletins port `StatusPageAppearanceDirectory` (ADR-0173 §8): the look the organization chose for its public pages (ADR-0163), in the organization that the request entered. Its
 * logos load from the address of the page, which takes nothing from another. One that cannot be read is the default: it is decoration, and who opens the page came for how the service is.
 */
export class ProductsStatusPageAppearanceDirectory implements StatusPageAppearanceDirectory {
  constructor(
    private readonly organization: OrganizationWidgetAppearanceReader,
    private readonly urls: WidgetLogoUrls,
    private readonly logger: AppLogger = new NestAppLogger(ProductsStatusPageAppearanceDirectory.name),
  ) {}

  async appearanceOf(tenantId: string, base?: string): Promise<PublicPageAppearance> {
    const urls = base === undefined ? this.urls : new WidgetLogoUrls(base);
    try {
      const { logo, ...look } = await organizationPublicPagesOf(this.organization);
      return { ...look, logo: { light: urls.urlOf(tenantId, logo.light), dark: urls.urlOf(tenantId, logo.dark) }, timeZone: DEFAULT_PUBLIC_PAGE_APPEARANCE.timeZone };
    } catch (error) {
      this.logger.warn('status_page_appearance_unavailable', { code: error instanceof Error ? error.name : 'UNKNOWN' });
      return DEFAULT_PUBLIC_PAGE_APPEARANCE;
    }
  }
}
