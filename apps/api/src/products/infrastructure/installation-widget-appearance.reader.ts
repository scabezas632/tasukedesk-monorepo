import type { WidgetAppearanceSettings } from '../../installation/application/ports/widget-appearance-settings.js';
import type { WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import type { OrganizationWidgetAppearanceReader } from '../application/product-widget-appearance.js';

/** `OrganizationWidgetAppearanceReader` over installation's `WidgetAppearanceSettings`, in the organization of the request: no options while it was never saved. */
export class InstallationWidgetAppearanceReader implements OrganizationWidgetAppearanceReader {
  constructor(private readonly settings: Pick<WidgetAppearanceSettings, 'widgetAppearance'>) {}

  async organizationOptions(): Promise<WidgetAppearanceOptions> {
    return (await this.settings.widgetAppearance())?.options ?? {};
  }
}
