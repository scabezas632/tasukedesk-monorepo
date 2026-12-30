import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { splitStoredBrand, storedBrandOf } from '../../../shared/infrastructure/persistence/stored-brand.js';
import type { BesideBrandDocs } from '../../../shared/infrastructure/persistence/stored-brand.js';
import { logosOf, parseWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { PublicPagesSchema, publicPagesOf } from '../../../shared/infrastructure/persistence/public-pages.schema.js';
import type { PublicPagesDoc } from '../../../shared/infrastructure/persistence/public-pages.schema.js';
import type { OrganizationBrandSetting, OrganizationPublicPagesSetting, OrganizationWidgetAppearanceSetting, WidgetAppearanceSettings } from '../../application/ports/widget-appearance-settings.js';

export const WIDGET_APPEARANCE_SETTINGS_COLLECTION = 'widget_appearance_settings';

/** ADR-0107 §22: the organization's level of the widget appearance, as the kernel parser normalised it (a field left out inherits the Tasuke default). */
export interface WidgetAppearanceDoc {
  colors?: { light?: Record<string, string>; dark?: Record<string, string> };
  radius?: number;
  font?: string;
  variant?: string;
  tasu?: boolean;
  seal?: boolean;
  theme?: string;
  logo?: { light?: string; dark?: string };
}

/** A level with when and by whom it was saved. */
export interface SavedLevelDoc<O = WidgetAppearanceDoc> {
  options: O;
  configuredAt: Date;
  configuredBy: Binary;
}

/**
 * One document per organization, in a collection of its own (no existing document changes shape). Options, ids, an instant and a counter: no personal data.
 * `revision` counts the saves of either level (`bumpRevision`); a document a product save created before the organization ever saved holds only that.
 */
export interface WidgetAppearanceSettingDoc {
  tenantId: Binary;
  /** ADR-0163: the brand, and what the organization's widget sets or replaces of it. Each absent until saved (or copied by `2026-12-22-001-brand`). The highlight and the category of Tasu are apart from the options (`BesideBrandDocs`). */
  brand?: SavedLevelDoc & BesideBrandDocs;
  widget?: SavedLevelDoc;
  /** ADR-0163 §5: what the organization's public pages set or replace of its brand. */
  publicPages?: SavedLevelDoc<PublicPagesDoc>;
  /** The look of before the brand, with its instant and author. NEVER written: a replica of an earlier version reads it during an update. A later version drops it. */
  appearance?: WidgetAppearanceDoc;
  configuredAt?: Date;
  configuredBy?: Binary;
  revision?: number;
}

// The colour and logo groups are small, fixed and written only from parsed options: mixed values, so their members stay exactly as written.
const WidgetAppearanceSchema = new Schema<WidgetAppearanceDoc>(
  {
    colors: { type: Schema.Types.Mixed, required: false },
    radius: { type: Number, required: false },
    font: { type: String, required: false },
    variant: { type: String, required: false },
    tasu: { type: Boolean, required: false },
    seal: { type: Boolean, required: false },
    theme: { type: String, required: false },
    logo: { type: Schema.Types.Mixed, required: false },
  },
  { _id: false, minimize: false },
);

const SAVED = { configuredAt: { type: Date, required: true }, configuredBy: { type: Schema.Types.UUID, required: true } } as const;
const SavedLevelSchema = new Schema<SavedLevelDoc>({ options: { type: WidgetAppearanceSchema, required: true }, ...SAVED }, { _id: false, minimize: false });
const SavedBrandSchema = new Schema<NonNullable<WidgetAppearanceSettingDoc['brand']>>({ options: { type: WidgetAppearanceSchema, required: true }, highlight: { type: Schema.Types.Mixed, required: false }, tasuCategory: { type: String, required: false }, ...SAVED }, { _id: false, minimize: false });
const SavedPublicPagesSchema = new Schema<SavedLevelDoc<PublicPagesDoc>>({ options: { type: PublicPagesSchema, required: true }, ...SAVED }, { _id: false, minimize: false });

export const WidgetAppearanceSettingSchema = new Schema<WidgetAppearanceSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    brand: { type: SavedBrandSchema, required: false },
    widget: { type: SavedLevelSchema, required: false },
    publicPages: { type: SavedPublicPagesSchema, required: false },
    // Absent together while only the revision was written (a product saved first): the organization is still unsaved.
    appearance: { type: WidgetAppearanceSchema, required: false },
    configuredAt: { type: Date, required: false },
    configuredBy: { type: Schema.Types.UUID, required: false },
    revision: { type: Number, required: false },
  },
  { collection: WIDGET_APPEARANCE_SETTINGS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// One per organization: two saves at once leave one document.
WidgetAppearanceSettingSchema.index({ tenantId: 1 }, { unique: true });

/** Stored options are what the kernel parser produced; parsed again on read, so anything else is corruption, not a business outcome. */
function optionsOf(doc: WidgetAppearanceDoc): WidgetAppearanceOptions {
  const parsed = parseWidgetAppearance(doc);
  if (parsed.isErr()) throw new Error('The organization has a corrupt widget appearance');
  return parsed.unwrap();
}

/** `WidgetAppearanceSettings` behind the tenant chokepoint: upserts of the organization's one document, the last save winning; saves are serialized by `revision`. */
export class MongoWidgetAppearanceSettings implements WidgetAppearanceSettings {
  constructor(private readonly settings: TenantScopedCollection<WidgetAppearanceSettingDoc>) {}

  async widgetAppearance(): Promise<OrganizationWidgetAppearanceSetting | undefined> {
    const saved = (await this.settings.findOne({}))?.widget;
    if (saved === undefined) return undefined; // never saved: only a revision or the other level, or nothing
    return { options: optionsOf(saved.options), configuredAt: saved.configuredAt, configuredBy: fromBinary(saved.configuredBy) };
  }

  configureWidgetAppearance(setting: OrganizationWidgetAppearanceSetting): Promise<void> {
    return this.saveLevel('widget', setting);
  }

  async brand(): Promise<OrganizationBrandSetting | undefined> {
    const saved = (await this.settings.findOne({}))?.brand;
    if (saved === undefined) return undefined; // as `widgetAppearance`
    const options = storedBrandOf(saved.options, saved);
    if (options.isErr()) throw new Error('The organization has a corrupt brand');
    return { options: options.unwrap(), configuredAt: saved.configuredAt, configuredBy: fromBinary(saved.configuredBy) };
  }

  configureBrand({ options, ...saved }: OrganizationBrandSetting): Promise<void> {
    const { brand, ...beside } = splitStoredBrand<WidgetAppearanceDoc>(options);
    return this.saveLevel('brand', { options: brand, ...beside, ...saved });
  }

  async publicPages(): Promise<OrganizationPublicPagesSetting | undefined> {
    const saved = (await this.settings.findOne({}))?.publicPages;
    return saved === undefined || saved === null ? undefined : { options: publicPagesOf(saved.options), configuredAt: saved.configuredAt, configuredBy: fromBinary(saved.configuredBy) };
  }

  configurePublicPages(setting: OrganizationPublicPagesSetting): Promise<void> {
    return this.saveLevel('publicPages', setting);
  }

  async retainedLogos(): Promise<readonly WidgetLogoRef[]> {
    const doc = await this.settings.findOne({});
    return doc?.appearance === undefined ? [] : logosOf(optionsOf(doc.appearance));
  }

  private async saveLevel(level: 'brand' | 'widget' | 'publicPages', { options, configuredBy, ...saved }: Omit<OrganizationWidgetAppearanceSetting, 'options'> & { readonly options: object } & BesideBrandDocs): Promise<void> {
    const plain = JSON.parse(JSON.stringify(options)) as WidgetAppearanceDoc; // nested values as they are stored: colours and logo references as text
    await this.settings.updateOne({}, { $set: { [level]: { ...saved, options: plain, configuredBy: toBinary(configuredBy) } } }, { upsert: true });
  }

  /** A write of the organization's one document (upserted): inside a transaction, a second one of a concurrent transaction is a write conflict. */
  async bumpRevision(): Promise<void> {
    await this.settings.updateOne({}, { $inc: { revision: 1 } }, { upsert: true });
  }
}
