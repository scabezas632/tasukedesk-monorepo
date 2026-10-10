import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** ADR-0018: the sequence of ticket numbers comes from the `counters` collection, one document per prefix of a tenant. */
export const COUNTERS_COLLECTION = 'counters';

/** The key of the counter of a prefix in a tenant (ADR-0030 §5: `{PREFIX}-{n}` and `TRI-n` are per tenant): the tenant comes first. */
export const counterKey = (tenantId: string, prefix: string): string => `${tenantId}:${prefix}`;

export interface TicketCounterDoc {
  /** `counterKey(tenant, prefix)`: the prefix is `IBU`, or `TRI` for tickets in triage. */
  _id: string;
  /** ADR-0030: the tenant the counter belongs to, stamped by the TenantScopedCollection (it is also the first part of the key). */
  tenantId: Binary;
  /** The last sequence handed out. */
  seq: number;
}

export const TicketCounterSchema = new Schema<TicketCounterDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    seq: { type: Number, required: true },
  },
  { collection: COUNTERS_COLLECTION, versionKey: false, timestamps: false },
);
