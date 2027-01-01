import { Schema } from 'mongoose';
import type { Binary } from './uuid-binary.js';

export const OUTBOX_COLLECTION = 'outbox';

/** Dispatch state machine: pending -> claimed -> published, or back to pending with backoff, or failed. */
export const OutboxStatus = {
  PENDING: 'pending',
  CLAIMED: 'claimed',
  PUBLISHED: 'published',
  FAILED: 'failed',
} as const;
export type OutboxStatus = (typeof OutboxStatus)[keyof typeof OutboxStatus];

/** Sanitized: the name and code of an error, never its message (messages can echo values). */
export interface OutboxLastError {
  name: string;
  code?: string | number;
}

/** One document per domain event (outbox-inbox, data model). Ids are BSON UUID (ADR-0018). */
export interface OutboxDoc {
  _id: Binary; // event id (UUIDv7)
  type: string;
  aggregateType: string;
  aggregateId: Binary;
  /** Aggregate version after the change; an ordering hint, never a gap detector. */
  aggregateVersion: number;
  /** The tenant of the event (ADR-0030). Required: a row without one is never written and, if found, never delivered. */
  tenantId: Binary;
  productId: Binary | null;
  payload: Record<string, unknown>;
  schemaVersion: number;
  correlationId: string;
  causationId: string;
  actor: { type: string; id: string; viaMcpClient?: string };
  occurredAt: Date;
  status: OutboxStatus;
  attempts: number;
  maxAttempts: number;
  /** Retry backoff for delivery failures only; initially `occurredAt`. */
  nextAttemptAt: Date;
  claimedBy: string | null;
  leaseExpiresAt: Date | null;
  /** When it was delivered. In Phase 1 that means "handled by every local handler". */
  publishedAt: Date | null;
  lastError: OutboxLastError | null;
  /**
   * D32: the number of this event in the thread of each ticket it concerns, given in the transaction that recorded it (`TicketEventSequencer`). Only on the
   * events a ticket's thread tells (`TICKET_THREAD_EVENT_TYPES`); envelope metadata, never part of a payload contract.
   */
  ticketSequence?: TicketSequenceEntry[];
  /**
   * ADR-0075: the identity of a fact its recorder may record again (a retried task), unique in the tenant. Only on the rows recorded with one; the rows
   * written before it, and every other row, have no such field.
   */
  dedupeKey?: string;
}

export interface TicketSequenceEntry {
  ticketId: Binary;
  number: number;
}

const ActorSchema = new Schema(
  { type: { type: String, required: true }, id: { type: String, required: true }, viaMcpClient: { type: String, required: false, default: undefined } },
  { _id: false },
);

export const OutboxSchema = new Schema<OutboxDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    type: { type: String, required: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: Schema.Types.UUID, required: true },
    aggregateVersion: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, default: null },
    payload: { type: Schema.Types.Mixed, required: true },
    schemaVersion: { type: Number, required: true },
    correlationId: { type: String, required: true },
    causationId: { type: String, required: true },
    actor: { type: ActorSchema, required: true },
    occurredAt: { type: Date, required: true },
    status: { type: String, enum: Object.values(OutboxStatus), required: true },
    attempts: { type: Number, required: true },
    maxAttempts: { type: Number, required: true },
    nextAttemptAt: { type: Date, required: true },
    claimedBy: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    publishedAt: { type: Date, default: null },
    lastError: { type: Schema.Types.Mixed, default: null },
    dedupeKey: { type: String },
    ticketSequence: { type: [new Schema({ ticketId: { type: Schema.Types.UUID, required: true }, number: { type: Number, required: true } }, { _id: false })], default: undefined },
  },
  { collection: OUTBOX_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// Claim of pending work, lease reclaim, replay/debugging and alerting on failures.
OutboxSchema.index({ status: 1, nextAttemptAt: 1 });
OutboxSchema.index({ status: 1, leaseExpiresAt: 1 });
OutboxSchema.index({ aggregateType: 1, aggregateId: 1, aggregateVersion: 1 });
OutboxSchema.index({ occurredAt: -1 }, { partialFilterExpression: { status: OutboxStatus.FAILED } });
// ADR-0075: a fact recorded with a dedupe key is written once per tenant. Partial: only the rows that carry a key enter it, so it builds on the rows
// written before it as they are, and the unique check never compares two rows without a key.
OutboxSchema.index({ tenantId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $exists: true } } });
// ADR-0191 §6: what was delivered, the oldest first. No TTL: each organization says when its data starts to be deleted. The key goes before the date, so that the rows that
// keep one, which stay, are never read on the way to the ones that go.
OutboxSchema.index({ tenantId: 1, dedupeKey: 1, publishedAt: 1 }, { partialFilterExpression: { status: OutboxStatus.PUBLISHED } });

/** The events delivered before a date. Never one with a dedupe key: without it, its fact could be told again (ADR-0075). */
export const deliveredBefore = (before: Date) => ({ status: OutboxStatus.PUBLISHED, publishedAt: { $lt: before }, dedupeKey: { $exists: false } });
