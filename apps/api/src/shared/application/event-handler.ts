import type { EventEnvelope } from './event-envelope.js';

/**
 * A local consumer of outbox events (Phase 1). It runs inside the inbox transaction of its `consumer` name,
 * so Mongo writes it makes through repositories commit together with the inbox row, and a redelivery is
 * ignored. A handler that throws is retried; a business rejection is logged and returned normally.
 * In Phase 2 the same handler body becomes a RabbitMQ consumer.
 */
export interface EventHandler {
  /** Stable name; part of the inbox key `consumer:eventId`. Never rename it: the inbox would see new events. */
  readonly consumer: string;
  /** Event types it reacts to, or `'*'` for every event. */
  readonly eventTypes: readonly string[] | '*';
  handle(event: EventEnvelope): Promise<void>;
}

export const handles = (handler: EventHandler, type: string): boolean =>
  handler.eventTypes === '*' || handler.eventTypes.includes(type);
