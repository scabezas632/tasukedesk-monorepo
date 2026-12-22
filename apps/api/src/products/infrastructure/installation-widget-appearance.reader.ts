import type { WidgetAppearanceSettings } from '../../installation/application/ports/widget-appearance-settings.js';
import type { PublicPageOptions } from '../../shared/kernel/public-page-options.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import type { OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from '../application/product-widget-appearance.js';

/** `OrganizationWidgetAppearanceReader` over installation's `WidgetAppearanceSettings`, in the organization of the request: no options while it was never saved. */
export class InstallationWidgetAppearanceReader implements OrganizationWidgetAppearanceReader {
  constructor(private readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance' | 'brand' | 'publicPages'>) {}

  async organizationOptions(): Promise<WidgetAppearanceOptions> {
    return (await this.settings.widgetAppearance())?.options ?? {};
  }

  async organizationBrand(): Promise<BrandOptions> {
    return (await this.settings.brand())?.options ?? {};
  }

  async organizationPublicPages(): Promise<PublicPageOptions> {
    return (await this.settings.publicPages())?.options ?? {};
  }
}

/** `WidgetAppearanceRevision` over the same store: the bump writes the organization's one document, in the unit of work of the product's save. */
export class InstallationWidgetAppearanceRevision implements WidgetAppearanceRevision {
  constructor(private readonly settings: Pick<WidgetAppearanceSettings, 'bumpRevision'>) {}

  bump(): Promise<void> {
    return this.settings.bumpRevision();
  }
}
