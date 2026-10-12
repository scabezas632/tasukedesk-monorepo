import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { FirstStepsDismissal } from '../../application/ports/first-steps.js';

export const INSTALLATION_SETTINGS_COLLECTION = 'installation_settings';
const FIRST_STEPS_KEY = 'first-steps';

/** The settings of an organization's installation pages, one document per `key` and organization. Ids and instants only. */
export interface InstallationSettingDoc {
  tenantId: Binary;
  key: string;
  dismissedAt: Date;
  dismissedBy: Binary;
}

export const InstallationSettingSchema = new Schema<InstallationSettingDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true },
    dismissedAt: { type: Date, required: true },
    dismissedBy: { type: Schema.Types.UUID, required: true },
  },
  { collection: INSTALLATION_SETTINGS_COLLECTION, versionKey: false, timestamps: false },
);
// One per key and organization: two dismissals at once leave one document.
InstallationSettingSchema.index({ tenantId: 1, key: 1 }, { unique: true });

/** `FirstStepsDismissal` behind the tenant chokepoint: an upsert that only ever inserts, so the first dismissal is the one kept. */
export class MongoFirstStepsDismissal implements FirstStepsDismissal {
  constructor(private readonly settings: TenantScopedCollection<InstallationSettingDoc>) {}

  async dismissedAt(): Promise<Date | undefined> {
    return (await this.settings.findOne({ key: FIRST_STEPS_KEY }))?.dismissedAt;
  }

  async dismiss(at: Date, agentId: string): Promise<void> {
    try {
      await this.settings.updateOne({ key: FIRST_STEPS_KEY }, { $setOnInsert: { dismissedAt: at, dismissedBy: toBinary(agentId) } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error; // a concurrent dismissal inserted it first: dismissed all the same
    }
  }
}
