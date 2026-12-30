import type { WidgetAppearanceSettings } from '../../installation/application/ports/widget-appearance-settings.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import { NestAppLogger } from '../../shared/infrastructure/nest-app-logger.js';
import { resolveBrand } from '../../shared/kernel/widget-appearance.js';
import type { TasuCategory } from '../../shared/kernel/widget-appearance.js';
import type { OrganizationTasuReader } from '../application/ports/organization-tasu.reader.js';

/** `OrganizationTasuReader` over installation's settings. A brand that cannot be read is General: it is decoration, and every agent enters the panel through this answer. */
export class InstallationOrganizationTasu implements OrganizationTasuReader {
  constructor(
    private readonly settings: Pick<WidgetAppearanceSettings, 'brand'>,
    private readonly logger: Pick<AppLogger, 'warn'> = new NestAppLogger(InstallationOrganizationTasu.name),
  ) {}

  async category(): Promise<TasuCategory> {
    try {
      return resolveBrand({ product: {}, organization: (await this.settings.brand())?.options ?? {} }).tasuCategory;
    } catch (error) {
      this.logger.warn('organization_tasu_unavailable', { code: error instanceof Error ? error.name : 'UNKNOWN' });
      return resolveBrand({ product: {}, organization: {} }).tasuCategory;
    }
  }
}
