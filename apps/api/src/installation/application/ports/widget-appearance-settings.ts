import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';

/** ADR-0107 §22: the organization's level of the widget appearance as it is kept: the options, and when and by whom they were saved. */
export interface OrganizationWidgetAppearanceSetting {
  readonly options: WidgetAppearanceOptions;
  readonly configuredAt: Date;
  readonly configuredBy: string;
}

/**
 * Application port: the organization's widget appearance (`widget_appearance_settings`, one document per organization, ADR-0107 §22). Options parsed by the
 * kernel, ids and instants only: never personal data. `undefined`: the organization never saved it, so its products inherit the Tasuke defaults.
 */
export interface WidgetAppearanceSettings {
  widgetAppearance(): Promise<OrganizationWidgetAppearanceSetting | undefined>;
  configureWidgetAppearance(setting: OrganizationWidgetAppearanceSetting): Promise<void>;
}
