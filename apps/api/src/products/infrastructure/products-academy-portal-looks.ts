import type { AcademyPortalLooks } from '../../knowledge/application/ports/academy-portal-looks.js';
import type { AcademyPortalOwner } from '../../knowledge/domain/academy-portal.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import { NestAppLogger } from '../../shared/infrastructure/nest-app-logger.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import type { GetPublicWidgetAppearance } from '../application/public-widget-appearance.js';
import { WidgetLogoUrls } from './http/widget-logo-urls.js';

/** Implements the knowledge port (ADR-0176 §3) over the public read of the widget. One that cannot be read is the default: it is decoration, and the customer came for the academy. */
export class ProductsAcademyPortalLooks implements AcademyPortalLooks {
  constructor(
    private readonly appearances: Pick<GetPublicWidgetAppearance, 'execute'>,
    private readonly urls: WidgetLogoUrls,
    private readonly logger: AppLogger = new NestAppLogger(ProductsAcademyPortalLooks.name),
  ) {}

  async lookOf({ productId, groupId }: AcademyPortalOwner, base?: string): Promise<PublicPageAppearance> {
    try {
      const found = await this.appearances.execute({ productKey: productId, groupKey: groupId });
      if (found.isErr()) return DEFAULT_PUBLIC_PAGE_APPEARANCE;
      const { ownerId, publicPages: { logo, ...look } } = found.unwrap();
      const urls = base === undefined ? this.urls : new WidgetLogoUrls(base);
      return { ...look, logo: { light: urls.urlOf(ownerId, logo.light), dark: urls.urlOf(ownerId, logo.dark) }, timeZone: DEFAULT_PUBLIC_PAGE_APPEARANCE.timeZone };
    } catch (error) {
      this.logger.warn('academy_portal_look_unavailable', { code: error instanceof Error ? error.name : 'UNKNOWN' });
      return DEFAULT_PUBLIC_PAGE_APPEARANCE;
    }
  }
}
