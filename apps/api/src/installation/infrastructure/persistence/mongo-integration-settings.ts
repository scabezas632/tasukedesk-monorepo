import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { IntegrationContentSetting, IntegrationSettings } from '../../application/ports/integration-settings.js';

export const INTEGRATION_SETTINGS_COLLECTION = 'integration_settings';

/**
 * ADR-0070 §8: the integration settings of an organization, one document per organization. A collection of its own, so no existing document changes shape
 * (`installation_settings` keeps the first steps). Flags, ids and instants only.
 */
export interface IntegrationSettingDoc {
  tenantId: Binary;
  contentInIntegrations: boolean;
  updatedAt: Date;
  updatedBy: Binary;
}

export const IntegrationSettingSchema = new Schema<IntegrationSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    contentInIntegrations: { type: Boolean, required: true },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, required: true },
  },
  { collection: INTEGRATION_SETTINGS_COLLECTION, versionKey: false, timestamps: false },
);
// One per organization: two changes at once leave one document.
IntegrationSettingSchema.index({ tenantId: 1 }, { unique: true });

/** `IntegrationSettings` behind the tenant chokepoint: an upsert of the organization's one document, the last change winning. */
export class MongoIntegrationSettings implements IntegrationSettings {
  constructor(private readonly settings: TenantScopedCollection<IntegrationSettingDoc>) {}

  async contentInIntegrations(): Promise<IntegrationContentSetting | undefined> {
    const doc = await this.settings.findOne({});
    return doc === null ? undefined : { enabled: doc.contentInIntegrations, updatedAt: doc.updatedAt, updatedBy: fromBinary(doc.updatedBy) };
  }

  async configureContentInIntegrations(enabled: boolean, at: Date, agentId: string): Promise<void> {
    await this.settings.updateOne({}, { $set: { contentInIntegrations: enabled, updatedAt: at, updatedBy: toBinary(agentId) } }, { upsert: true });
  }
}
