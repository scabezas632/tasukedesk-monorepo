import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { parseWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import type { OrganizationWidgetAppearanceSetting, WidgetAppearanceSettings } from '../../application/ports/widget-appearance-settings.js';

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

/**
 * One document per organization, in a collection of its own (no existing document changes shape). Options, ids, an instant and a counter: no personal data.
 * `revision` counts the saves of either level (`bumpRevision`); a document a product save created before the organization ever saved holds only that.
 */
export interface WidgetAppearanceSettingDoc {
  tenantId: Binary;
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

export const WidgetAppearanceSettingSchema = new Schema<WidgetAppearanceSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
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
    const doc = await this.settings.findOne({});
    if (doc?.appearance === undefined || doc.configuredAt === undefined || doc.configuredBy === undefined) return undefined; // never saved: only a revision, or nothing
    return { options: optionsOf(doc.appearance), configuredAt: doc.configuredAt, configuredBy: fromBinary(doc.configuredBy) };
  }

  async configureWidgetAppearance(setting: OrganizationWidgetAppearanceSetting): Promise<void> {
    const appearance = JSON.parse(JSON.stringify(setting.options)) as WidgetAppearanceDoc; // plain nested values: colours and logo references as text
    await this.settings.updateOne({}, { $set: { appearance, configuredAt: setting.configuredAt, configuredBy: toBinary(setting.configuredBy) } }, { upsert: true });
  }

  /** A write of the organization's one document (upserted): inside a transaction, a second one of a concurrent transaction is a write conflict. */
  async bumpRevision(): Promise<void> {
    await this.settings.updateOne({}, { $inc: { revision: 1 } }, { upsert: true });
  }
}
