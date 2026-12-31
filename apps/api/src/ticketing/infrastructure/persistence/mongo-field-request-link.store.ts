import { Schema } from 'mongoose';
import type { Model } from 'mongoose';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { FieldRequestLinkEntry, FieldRequestLinkStore } from '../links/field-request-link.store.js';

export const FIELD_REQUEST_LINKS_COLLECTION = 'field_request_links';
/** The Mongoose model name of the collection, one spelling for its registration and its lookup. */
export const FIELD_REQUEST_LINK_MODEL = 'FieldRequestLink';

export interface FieldRequestLinkDoc {
  /** SHA-256 hex of the token, never the token. */
  _id: string;
  tenantId: Binary;
  requestId: Binary;
  expiresAt: Date;
}

export const FieldRequestLinkSchema = new Schema<FieldRequestLinkDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    requestId: { type: Schema.Types.UUID, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: FIELD_REQUEST_LINKS_COLLECTION, versionKey: false, timestamps: false },
);
// MongoDB forgets a link once it expired. The request it was of stays: it says what the customer was asked for.
FieldRequestLinkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * `FieldRequestLinkStore` over an UNSCOPED collection (ADR-0145 §9): the page names no organization, its link does, so it is not behind the tenant chokepoint and lives in
 * the global directory's database, beside the other keys that are unique in the whole installation (ADR-0030 §3).
 */
export class MongoFieldRequestLinkStore implements FieldRequestLinkStore {
  constructor(private readonly model: Model<FieldRequestLinkDoc>) {}

  async record({ tokenHash, requestId, tenantId, expiresAt }: FieldRequestLinkEntry): Promise<void> {
    await this.model.updateOne({ _id: tokenHash }, { $set: { tenantId: toBinary(tenantId), requestId: toBinary(requestId), expiresAt } }, { upsert: true }).exec();
  }

  async find(tokenHash: string): Promise<FieldRequestLinkEntry | undefined> {
    const doc = await this.model.findById(tokenHash).lean<FieldRequestLinkDoc>().exec();
    return doc === null ? undefined : { tokenHash, requestId: fromBinary(doc.requestId), tenantId: TenantId(fromBinary(doc.tenantId)), expiresAt: doc.expiresAt };
  }

  async forget(requestIds: readonly string[]): Promise<void> {
    if (requestIds.length > 0) await this.model.deleteMany({ requestId: { $in: requestIds.map(toBinary) } }).exec(); // the id of a request is unique in the installation
  }
}
