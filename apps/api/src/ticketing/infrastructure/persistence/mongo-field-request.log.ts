import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { FieldRequest, FieldRequestLog } from '../../application/ports/field-request.log.js';

export const FIELD_REQUESTS_COLLECTION = 'field_requests';

/** ADR-0145 §3: one request of fields to the customer of a ticket: ids and an instant. A new collection: nothing existing changes shape. */
export interface FieldRequestDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  ticketId: Binary;
  contactId: Binary;
  ruleId: Binary | null;
  fieldIds: Binary[];
  requestedAt: Date;
}

export const FieldRequestSchema = new Schema<FieldRequestDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ticketId: { type: Schema.Types.UUID, required: true },
    contactId: { type: Schema.Types.UUID, required: true },
    ruleId: { type: Schema.Types.UUID, default: null },
    fieldIds: { type: [{ type: Schema.Types.UUID }], required: true },
    requestedAt: { type: Date, required: true },
  },
  { collection: FIELD_REQUESTS_COLLECTION, versionKey: false, timestamps: false },
);
// The requests of a ticket. Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
FieldRequestSchema.index({ tenantId: 1, ticketId: 1 });

/** `FieldRequestLog` behind the tenant chokepoint: `record` is an upsert by id that only ever inserts. */
export class MongoFieldRequestLog implements FieldRequestLog {
  constructor(private readonly requests: TenantScopedCollection<FieldRequestDoc>) {}

  async record(request: FieldRequest): Promise<void> {
    const insert = {
      ticketId: toBinary(request.ticketId),
      contactId: toBinary(request.contactId),
      ruleId: request.ruleId === null ? null : toBinary(request.ruleId),
      fieldIds: request.fieldIds.map(toBinary),
      requestedAt: request.requestedAt,
    };
    await this.requests.findOneAndUpdate({ _id: toBinary(request.id) }, { $setOnInsert: insert }, { upsert: true });
  }

  async requestedFieldIds(ticketId: string): Promise<ReadonlySet<string>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return new Set();
    const docs = await this.requests.find({ ticketId: toBinary(id) });
    return new Set(docs.flatMap((doc) => doc.fieldIds.map(fromBinary)));
  }
}
