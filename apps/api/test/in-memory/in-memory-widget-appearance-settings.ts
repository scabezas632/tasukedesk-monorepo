import type { OrganizationBrandSetting, OrganizationWidgetAppearanceSetting, WidgetAppearanceSettings } from '../../src/installation/application/ports/widget-appearance-settings.js';
import type { WidgetAppearanceOptions, WidgetLogoRef } from '../../src/shared/kernel/widget-appearance.js';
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
  private readonly brands = new TenantRows<OrganizationBrandSetting>();
  /** What an appearance of before the brand names (ADR-0163); a test sets it. */
  retained: readonly WidgetLogoRef[] = [];
  private readonly revisions = new TenantRows<number>();

  widgetAppearance(): Promise<OrganizationWidgetAppearanceSetting | undefined> {
    const row = this.rows.get(testTenants.current());
    return Promise.resolve(row === undefined ? undefined : copyOf(row));
  }

  configureWidgetAppearance(setting: OrganizationWidgetAppearanceSetting): Promise<void> {
    this.rows.set(testTenants.current(), copyOf(setting));
    return Promise.resolve();
  }

  brand(): Promise<OrganizationBrandSetting | undefined> {
    const row = this.brands.get(testTenants.current());
    return Promise.resolve(row === undefined ? undefined : copyOf(row));
  }

  configureBrand(setting: OrganizationBrandSetting): Promise<void> {
    this.brands.set(testTenants.current(), copyOf(setting));
    return Promise.resolve();
  }

  retainedLogos(): Promise<readonly WidgetLogoRef[]> {
    return Promise.resolve(this.retained);
  }

  bumpRevision(): Promise<void> {
    this.revisions.set(testTenants.current(), this.revision() + 1);
    return Promise.resolve();
  }

  /** The revision of the organization of the test context: how many saves of either level bumped it. */
  revision(): number {
    return this.revisions.get(testTenants.current()) ?? 0;
  }

  clear(): void {
    this.rows.clear();
    this.brands.clear();
    this.retained = [];
    this.revisions.clear();
  }
}
