import type { EventEnvelope } from '../../shared/application/event-envelope.js';
import type { EventHandler } from '../../shared/application/event-handler.js';
import { factsOf } from '../domain/audit-entry.js';
import type { AuditEntryAppender } from './ports/audit-entry-appender.js';

/**
 * Feeds `audit_entries` from every outbox event (ADR-0021). Generic on purpose: it knows event envelopes,
 * not tickets. In Phase 2 this body becomes one more RabbitMQ consumer without changes.
 *
 * OPEN POINT: rebuilding the projection (drop `audit_entries` and replay the retained outbox) needs the inbox
 * rows of the consumer `audit` to be reset first (delete `inbox` documents whose `consumer` is `audit`),
 * otherwise the inbox treats every replayed event as already processed. A rebuild tool is not part of Phase 1.
 */
export class AuditProjectionHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'audit';
  readonly eventTypes = '*' as const;

  constructor(private readonly entries: AuditEntryAppender) {}

  async handle(event: EventEnvelope): Promise<void> {
    await this.entries.append({
      eventId: event.id,
      eventType: event.type,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      aggregateVersion: event.aggregateVersion,
      tenantId: event.tenantId,
      productId: event.productId,
      actor: event.actor,
      occurredAt: event.occurredAt,
      correlationId: event.correlationId,
      facts: factsOf(event.payload),
    });
  }
}
