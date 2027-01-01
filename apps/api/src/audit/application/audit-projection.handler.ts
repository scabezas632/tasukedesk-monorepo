import type { EventEnvelope } from '../../shared/application/event-envelope.js';
import type { EventHandler } from '../../shared/application/event-handler.js';
import { factsOf } from '../domain/audit-entry.js';
import type { AuditEntryAppender } from './ports/audit-entry-appender.js';

/**
 * ADR-0080 §10: a personal quick reply is seen by its owner only, and its changes are not audited. Its events exist (they carry the scope); the trail skips them.
 * ADR-0140 §3: a personal notice (`notifications.agent-notified`) is not an action of anybody: its event exists for the Slack direct message, and the trail skips it.
 */
const isUnaudited = (event: EventEnvelope): boolean =>
  event.type === 'notifications.agent-notified' || (event.type.startsWith('canned-responses.') && event.payload['scope'] === 'PERSONAL');

/**
 * Feeds `audit_entries` from every outbox event (ADR-0021), except the changes of a personal quick reply (ADR-0080 §10) and the personal notices (ADR-0140 §3). Generic on purpose: it knows event envelopes,
 * not tickets. In Phase 2 this body becomes one more RabbitMQ consumer without changes.
 *
 * The outbox keeps only the delivered events of its last 90 days (ADR-0191 §6), and the trail lasts longer: NEVER drop `audit_entries` to rebuild it, only the entries whose event
 * is still there. What is older cannot be written again.
 *
 * OPEN POINT: rebuilding the projection (those entries, from the retained outbox) needs the inbox
 * rows of the consumer `audit` to be reset first (delete `inbox` documents whose `consumer` is `audit`),
 * otherwise the inbox treats every replayed event as already processed. A rebuild tool is not part of Phase 1.
 */
export class AuditProjectionHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'audit';
  readonly eventTypes = '*' as const;

  constructor(private readonly entries: AuditEntryAppender) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (isUnaudited(event)) return;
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
      facts: factsOf(event.payload, event.type),
    });
  }
}
