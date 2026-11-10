import type { OrganizationWidgetAppearanceSetting, WidgetAppearanceSettings } from '../../src/installation/application/ports/widget-appearance-settings.js';
import type { WidgetAppearanceOptions } from '../../src/shared/kernel/widget-appearance.js';
import { testTenants } from '../support/tenant.js';
import { TenantRows } from './tenant-rows.js';

/** The options are plain JSON values (colours and logo references as text): a JSON round trip is their deep copy. */
const copyOf = (setting: OrganizationWidgetAppearanceSetting): OrganizationWidgetAppearanceSetting => ({
  options: JSON.parse(JSON.stringify(setting.options)) as WidgetAppearanceOptions,
  configuredAt: new Date(setting.configuredAt),
  configuredBy: setting.configuredBy,
});

/** `WidgetAppearanceSettings` in memory: one setting per organization of the test context, the last save winning, as the Mongo upsert does. */
export class InMemoryWidgetAppearanceSettings implements WidgetAppearanceSettings {
  private readonly rows = new TenantRows<OrganizationWidgetAppearanceSetting>();

  widgetAppearance(): Promise<OrganizationWidgetAppearanceSetting | undefined> {
    const row = this.rows.get(testTenants.current());
    return Promise.resolve(row === undefined ? undefined : copyOf(row));
  }

  configureWidgetAppearance(setting: OrganizationWidgetAppearanceSetting): Promise<void> {
    this.rows.set(testTenants.current(), copyOf(setting));
    return Promise.resolve();
  }

  clear(): void {
    this.rows.clear();
  }
}
