import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import type { BrandOptions, WidgetAppearanceOptions, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';

/** ADR-0107 §22: the organization's level of the widget appearance as it is kept: the options, and when and by whom they were saved. */
export interface OrganizationWidgetAppearanceSetting {
  readonly options: WidgetAppearanceOptions;
  readonly configuredAt: Date;
  readonly configuredBy: string;
}

/** ADR-0163 §1: the organization's brand as it is kept, in the same document. */
export interface OrganizationBrandSetting {
  readonly options: BrandOptions;
  readonly configuredAt: Date;
  readonly configuredBy: string;
}

/** ADR-0163 §5: the organization's options of the public pages as they are kept, in the same document. */
export interface OrganizationPublicPagesSetting {
  readonly options: PublicPageOptions;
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
  /** ADR-0163 §1: the organization's brand; `undefined` while never saved. */
  brand(): Promise<OrganizationBrandSetting | undefined>;
  configureBrand(setting: OrganizationBrandSetting): Promise<void>;
  /** ADR-0163 §5: the organization's options of the public pages; `undefined` while never saved. */
  publicPages(): Promise<OrganizationPublicPagesSetting | undefined>;
  configurePublicPages(setting: OrganizationPublicPagesSetting): Promise<void>;
  /** ADR-0163, migration: the logos the appearance of before the brand still names; their files are kept while it exists. */
  retainedLogos(): Promise<readonly WidgetLogoRef[]>;
  /**
   * Increments the organization's appearance revision, kept on the same document (created when missing, still with no options: the organization stays
   * unsaved). Every save of the organization's or a product's appearance calls it in its unit of work, so two concurrent saves write one document and
   * conflict: one transaction runs again on fresh reads (ADR-0107 §22, the write skew between the two levels).
   */
  bumpRevision(): Promise<void>;
}
