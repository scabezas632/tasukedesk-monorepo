import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { TrackTicketDependency } from '../../application/track-ticket-dependency.js';

/**
 * What may resolve a dependency, or open it again: a move of its dependent ticket, its reopening by a customer message, its discard and its restore. And the
 * opening of the internal request itself, whose dependency opens the escalation window of its origin ticket (ADR-0125 §2).
 */
const LIFECYCLE_EVENTS = ['ticketing.ticket-status-changed', 'ticketing.ticket-reopened', 'ticketing.ticket-discarded', 'ticketing.ticket-restored', 'ticketing.internal-request-opened'] as const;
type LifecycleEvent = (typeof LIFECYCLE_EVENTS)[number];
const isLifecycleEvent = (type: string): type is LifecycleEvent => (LIFECYCLE_EVENTS as readonly string[]).includes(type);

/**
 * The categories whose entry or exit may change a dependency (ADR-0110 §3: SOLVED, CLOSED) or whose turn it is in the window of its origin ticket (ADR-0125
 * §3: WAITING_CUSTOMER, the other product waits for the requester).
 */
const TRACKED: ReadonlySet<string> = new Set(['SOLVED', 'CLOSED', 'WAITING_CUSTOMER']);

const REASON = 'ticket-dependency-lifecycle';

/**
 * ADR-0110 §3: a dependency is open while its dependent ticket is not SOLVED, CLOSED or DISCARDED, and opens again if that ticket is reopened. This only translates
 * the events of a ticket into `TrackTicketDependency` as the system (golden rule 3), caused by the event; the use case reads the ticket as it is now, so a late or
 * repeated event converges, and records `ticket-dependency-resolved` or `-reopened` at most once. A move that neither enters nor leaves SOLVED, CLOSED or
 * WAITING_CUSTOMER is not asked about. A payload that breaks its contract fails for good without being echoed; a stale write is thrown so that the dispatcher retries.
 */
export class TicketDependencyLifecycleHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-dependency-lifecycle';
  readonly eventTypes = LIFECYCLE_EVENTS;

  constructor(private readonly track: Pick<TrackTicketDependency, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!isLifecycleEvent(event.type)) return;
    const ticketId = this.ticketOf(event, event.type);
    if (ticketId === undefined) return;
    const result = await this.track.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      dependentTicketId: ticketId,
      occurredAt: event.occurredAt,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }

  /** The ticket the event changed, or `undefined` for a move that cannot change a dependency. */
  private ticketOf(event: EventEnvelope, type: LifecycleEvent): string | undefined {
    const parsed = ticketingEventSchemas[type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    if (type === 'ticketing.ticket-status-changed') {
      const { from, to } = parsed.data as { from: string; to: string };
      if (!TRACKED.has(from) && !TRACKED.has(to)) return undefined;
    }
    if (type === 'ticketing.internal-request-opened') return (parsed.data as { dependentTicketId: string }).dependentTicketId;
    return (parsed.data as { ticketId: string }).ticketId;
  }
}
