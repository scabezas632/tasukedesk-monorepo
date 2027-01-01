import { Schema } from 'mongoose';
import type { Binary } from './uuid-binary.js';

export const INBOX_COLLECTION = 'inbox';

/** How long a processed marker is kept: longer than any realistic redelivery or replay horizon. */
export const INBOX_RETENTION_SECONDS = 30 * 24 * 3600;

/** One document per consumer per event. `_id` is `${consumer}:${eventId}`, the unique key. */
export interface InboxDoc {
  _id: string;
  consumer: string;
  eventId: Binary;
  eventType: string;
  processedAt: Date;
}

export const InboxSchema = new Schema<InboxDoc>(
  {
    _id: { type: String, required: true },
    consumer: { type: String, required: true },
    eventId: { type: Schema.Types.UUID, required: true },
    eventType: { type: String, required: true },
    processedAt: { type: Date, required: true },
  },
  { collection: INBOX_COLLECTION, versionKey: false, timestamps: false },
);

// Keying by eventId alone would be wrong as soon as two consumers read the same event.
// The TTL applies to the inbox only: what the outbox delivered goes by the periods of its organization (ADR-0191 §6). A projection rebuild must also reset
// the inbox rows of its consumer, see AuditProjectionHandler.
InboxSchema.index({ processedAt: 1 }, { expireAfterSeconds: INBOX_RETENTION_SECONDS });
