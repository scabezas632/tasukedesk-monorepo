import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ERASURE_REGISTER_COLLECTION = 'erasure_register';

/**
 * One erasure (ADR-0191 §8). Ids, a date and fingerprints: an address or a `Message-ID` is recognised when it is seen again, and never read from here.
 */
export interface ErasureRegisterDoc {
  /** The id of the request. */
  _id: Binary;
  tenantId: Binary;
  at: Date;
  contactIds: Binary[];
  erased: Binary[];
  inCopy: Binary[];
  kept: Binary[];
  texts: Binary[];
  /** The ids the tickets had where they were imported from (`zendesk:123`). */
  imports: string[];
  mails: string[];
  addresses: string[];
}

const id = { type: Schema.Types.UUID, required: true } as const;

export const ErasureRegisterSchema = new Schema<ErasureRegisterDoc>(
  {
    _id: id,
    tenantId: id,
    at: { type: Date, required: true },
    contactIds: { type: [{ type: Schema.Types.UUID }], required: true },
    erased: { type: [{ type: Schema.Types.UUID }], required: true },
    inCopy: { type: [{ type: Schema.Types.UUID }], required: true },
    kept: { type: [{ type: Schema.Types.UUID }], required: true },
    texts: { type: [{ type: Schema.Types.UUID }], required: true },
    imports: { type: [String], required: true },
    mails: { type: [String], required: true },
    addresses: { type: [String], required: true },
  },
  { collection: ERASURE_REGISTER_COLLECTION, versionKey: false, timestamps: false },
);

// What the import and every e-mail received ask.
ErasureRegisterSchema.index({ tenantId: 1, imports: 1 });
ErasureRegisterSchema.index({ tenantId: 1, mails: 1 });
