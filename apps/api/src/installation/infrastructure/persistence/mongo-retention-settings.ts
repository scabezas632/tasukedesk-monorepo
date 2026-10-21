import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { RetentionStartsFrom } from '../../application/ports/retention-settings.js';
import type { AttachmentRetentionSetting, RetentionSettings } from '../../application/ports/retention-settings.js';

export const RETENTION_SETTINGS_COLLECTION = 'retention_settings';

/**
 * ADR-0072 §5: the retention settings of an organization, one document per organization, in a collection of its own (no existing document changes shape).
 * Room for per-product exceptions: an optional `productOverrides` would be added beside these fields, and a document without it stays valid.
 */
export interface RetentionSettingDoc {
  tenantId: Binary;
  attachmentRetentionDays: number;
  attachmentRetentionStartsFrom: RetentionStartsFrom;
  configuredAt: Date;
  configuredBy: Binary;
}

export const RetentionSettingSchema = new Schema<RetentionSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    attachmentRetentionDays: { type: Number, required: true },
    attachmentRetentionStartsFrom: { type: String, required: true, enum: Object.values(RetentionStartsFrom) },
    configuredAt: { type: Date, required: true },
    configuredBy: { type: Schema.Types.UUID, required: true },
  },
  { collection: RETENTION_SETTINGS_COLLECTION, versionKey: false, timestamps: false },
);
// One per organization: two saves at once leave one document.
RetentionSettingSchema.index({ tenantId: 1 }, { unique: true });

/** `RetentionSettings` behind the tenant chokepoint: an upsert of the organization's one document, the last save winning. */
export class MongoRetentionSettings implements RetentionSettings {
  constructor(private readonly settings: TenantScopedCollection<RetentionSettingDoc>) {}

  async attachmentRetention(): Promise<AttachmentRetentionSetting | undefined> {
    const doc = await this.settings.findOne({});
    return doc === null
      ? undefined
      : { days: doc.attachmentRetentionDays, startsFrom: doc.attachmentRetentionStartsFrom, configuredAt: doc.configuredAt, configuredBy: fromBinary(doc.configuredBy) };
  }

  async configureAttachmentRetention(setting: AttachmentRetentionSetting): Promise<void> {
    await this.settings.updateOne(
      {},
      { $set: { attachmentRetentionDays: setting.days, attachmentRetentionStartsFrom: setting.startsFrom, configuredAt: setting.configuredAt, configuredBy: toBinary(setting.configuredBy) } },
      { upsert: true },
    );
  }
}
