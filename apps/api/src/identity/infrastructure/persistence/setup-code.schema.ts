import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** In the directory database (ADR-0030 §3): a setup code is asked for before anybody of its organization signed in (ADR-0052 §4). */
export const SETUP_CODES_COLLECTION = 'installation_setup_codes';

/** A setup code of an organization without an administrator. `_id` is the SHA-256 of the code: the code itself is never stored. The TTL index drops it once it expired. */
export interface SetupCodeDoc {
  _id: string;
  tenantId: Binary;
  createdAt: Date;
  expiresAt: Date;
}

export const SetupCodeSchema = new Schema<SetupCodeDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: SETUP_CODES_COLLECTION, versionKey: false, timestamps: false },
);

SetupCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
SetupCodeSchema.index({ tenantId: 1 });
