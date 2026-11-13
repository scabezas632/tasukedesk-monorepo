import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { TicketDependencyFactStore, TicketDependencyTransitionKind } from '../../application/ports/ticket-dependency-fact.store.js';

const KIND_OF = {
  'ticketing.internal-request-opened': 'OPENED',
  'ticketing.ticket-dependency-resolved': 'RESOLVED',
  'ticketing.ticket-dependency-reopened': 'REOPENED',
} as const satisfies Record<string, TicketDependencyTransitionKind>;
type DependencyEventType = keyof typeof KIND_OF;
const EVENT_TYPES: readonly DependencyEventType[] = Object.keys(KIND_OF) as DependencyEventType[];
const isDependencyEvent = (type: string): type is DependencyEventType => Object.hasOwn(KIND_OF, type);

/**
 * ADR-0110 §6: feeds `ticket_dependency_facts` from the dependency events, ids and instants only. It runs inside the inbox transaction of its consumer name, and
 * every write is keyed by the dependency (the event's aggregate) and the dependency's version after the event, so a redelivery or a reordering converges on the
 * same row. It never reads the tickets: the open intervals come from the transitions alone.
 */
export class TicketDependencyFactsHandler implements EventHandler {
  readonly consumer = 'analytics-ticket-dependency-facts';
  readonly eventTypes: readonly string[] = EVENT_TYPES;

  constructor(private readonly facts: TicketDependencyFactStore) {}

  async handle(event: EventEnvelope): Promise<void> {
    const type = event.type;
    if (!isDependencyEvent(type)) throw new PermanentHandlerError(`${type} is not a ticket dependency event`, 'UNSUPPORTED_EVENT');
    const kind = KIND_OF[type];
    const parsed = ticketingEventSchemas[type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD');
    await this.facts.record({ dependencyId: event.aggregateId, ...parsed.data }, { kind, at: event.occurredAt, version: event.aggregateVersion });
  }
}
