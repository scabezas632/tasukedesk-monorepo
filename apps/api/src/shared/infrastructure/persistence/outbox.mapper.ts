import type { EventEnvelope } from '../../application/event-envelope.js';
import type { ActorSummary } from '../../kernel/actor-ref.js';
import type { DomainEvent } from '../../kernel/domain-event.js';
import { TenantId } from '../../kernel/tenant-id.js';
import { isCanonicalUuid } from '../../kernel/uuid.js';
import type { EventSchemaRegistry } from './event-schema-registry.js';
import { OutboxStatus } from './outbox.schema.js';
import type { OutboxDoc } from './outbox.schema.js';
import { fromBinary, toBinary } from './uuid-binary.js';
import type { Binary } from './uuid-binary.js';

export const DEFAULT_MAX_ATTEMPTS = 8;

/** Domain event <-> outbox document <-> consumer envelope. The only place that knows the document shape. */
export class OutboxMapper {
  constructor(
    private readonly schemas: EventSchemaRegistry,
    private readonly maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
  ) {}

  /** Validates the tenant and the payload with its contract first: it throws before anything reaches the database. */
  toDocument(event: DomainEvent, meta: { readonly aggregateVersion: number; readonly dedupeKey?: string | undefined }): OutboxDoc {
    // A bug, never input: every event is built from a DomainContext, which always has the actor's tenant (ADR-0030).
    if (typeof event.tenantId !== 'string' || !isCanonicalUuid(event.tenantId)) throw new Error(`Event ${event.type} has no valid tenant`);
    const payload = this.schemas.parse(event.type, event.payload, event.schemaVersion);
    return {
      _id: toBinary(event.id),
      type: event.type,
      aggregateType: event.aggregateType,
      aggregateId: toBinary(event.aggregateId),
      aggregateVersion: meta.aggregateVersion,
      tenantId: toBinary(event.tenantId),
      productId: event.productId === null ? null : toBinary(event.productId),
      payload,
      schemaVersion: event.schemaVersion,
      correlationId: event.correlationId,
      causationId: event.causationId,
      actor: { type: event.actor.type, id: event.actor.id, ...(event.actor.viaMcpClient === undefined ? {} : { viaMcpClient: event.actor.viaMcpClient }) }, // ADR-0156 §11
      occurredAt: event.occurredAt,
      status: OutboxStatus.PENDING,
      attempts: 0,
      maxAttempts: this.maxAttempts,
      nextAttemptAt: event.occurredAt,
      claimedBy: null,
      leaseExpiresAt: null,
      publishedAt: null,
      lastError: null,
      ...(meta.dedupeKey === undefined ? {} : { dedupeKey: meta.dedupeKey }), // ADR-0075: only on a row recorded with one
    };
  }

  /**
   * Throws when the row cannot become a valid envelope (unknown type, payload that breaks its contract, no tenant, ids
   * that are not UUIDs): such a row is poison and the dispatcher fails it instead of handing consumers bad input.
   */
  toEnvelope(doc: OutboxDoc): EventEnvelope {
    if ((doc.tenantId as Binary | null | undefined) == null) throw new Error('An outbox row has no tenant'); // the row is untrusted: its type is not echoed
    const payload = this.schemas.parse(doc.type, doc.payload, doc.schemaVersion);
    return {
      id: fromBinary(doc._id),
      type: doc.type,
      schemaVersion: doc.schemaVersion,
      occurredAt: doc.occurredAt,
      aggregateType: doc.aggregateType,
      aggregateId: fromBinary(doc.aggregateId),
      aggregateVersion: doc.aggregateVersion,
      tenantId: TenantId(fromBinary(doc.tenantId)),
      productId: doc.productId === null ? null : fromBinary(doc.productId),
      actor: doc.actor as ActorSummary, // written by toDocument from an ActorSummary
      correlationId: doc.correlationId,
      causationId: doc.causationId,
      payload,
      ...(doc.ticketSequence === undefined || doc.ticketSequence === null ? {} : { ticketSequence: Object.fromEntries(doc.ticketSequence.map((entry) => [fromBinary(entry.ticketId), entry.number])) }),
    };
  }
}
