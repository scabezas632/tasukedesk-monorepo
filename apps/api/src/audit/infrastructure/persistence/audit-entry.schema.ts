import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { AuditFact } from '../../domain/audit-entry.js';

export const AUDIT_ENTRIES_COLLECTION = 'audit_entries';

/** Append-only projection of outbox events (ADR-0021). Ids are BSON UUID; `_id` is the event id. */
export interface AuditEntryDoc {
  _id: Binary;
  eventType: string;
  aggregateType: string;
  aggregateId: Binary;
  aggregateVersion: number;
  tenantId: Binary;
  productId: Binary | null;
  actor: { type: string; id: string };
  occurredAt: Date;
  correlationId: string;
  facts: Record<string, AuditFact>;
}

const ActorSchema = new Schema({ type: { type: String, required: true }, id: { type: String, required: true } }, { _id: false });

export const AuditEntrySchema = new Schema<AuditEntryDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    eventType: { type: String, required: true },
    aggregateType: { type: String, required: true },
    aggregateId: { type: Schema.Types.UUID, required: true },
    aggregateVersion: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, default: null },
    actor: { type: ActorSchema, required: true },
    occurredAt: { type: Date, required: true },
    correlationId: { type: String, required: true },
    facts: { type: Schema.Types.Mixed, required: true },
  },
  { collection: AUDIT_ENTRIES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// Timeline of one aggregate (ticket, escalation), reads per product and per actor.
AuditEntrySchema.index({ aggregateType: 1, aggregateId: 1, occurredAt: 1, _id: 1 });
AuditEntrySchema.index({ productId: 1, occurredAt: 1 });
AuditEntrySchema.index({ 'actor.type': 1, 'actor.id': 1, occurredAt: 1 });
// ADR-0080 §10: the history of a quick reply, the first read that serves a request: it leads with the tenant (ADR-0030 §2), newest first.
AuditEntrySchema.index({ tenantId: 1, aggregateType: 1, aggregateId: 1, occurredAt: -1, _id: -1 });
// ADR-0191 §6: the period of the trail, which each organization sets: no TTL.
AuditEntrySchema.index({ tenantId: 1, occurredAt: 1 });

export const occurredBefore = (before: Date) => ({ occurredAt: { $lt: before } });
