import { ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { FollowOriginTicket } from '../../application/follow-origin-ticket.js';

/** What may end the origin ticket of an internal request, or end it no more: a move of its workflow, its discard, its reopening and its restore (ADR-0154 §8). */
const LIFECYCLE_EVENTS = ['ticketing.ticket-status-changed', 'ticketing.ticket-discarded', 'ticketing.ticket-reopened', 'ticketing.ticket-restored'] as const;
type LifecycleEvent = (typeof LIFECYCLE_EVENTS)[number];
const isLifecycleEvent = (type: string): type is LifecycleEvent => (LIFECYCLE_EVENTS as readonly string[]).includes(type);

/** The categories whose entry or exit may end the origin ticket or undo it (ADR-0154 §1); moves between open categories do not count. */
const TRACKED: ReadonlySet<string> = new Set(['SOLVED', 'CLOSED']);

const REASON = 'origin-ticket-lifecycle';

/**
 * ADR-0154 §8: the dependencies of a ticket remember when it ended, and forget it when it is reopened or restored. This only translates the lifecycle events of a
 * ticket into `FollowOriginTicket` as the system (golden rule 3), caused by the event, with the event's instant and its actor as who ended it; the use case reads
 * the ticket as it is now. The actor is never filtered: an automation that solved the ticket still counts (ADR-0154 §3). A payload that breaks its contract fails
 * for good without being echoed; a stale write is thrown so that the dispatcher retries.
 */
export class OriginTicketLifecycleHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-origin-ticket-lifecycle';
  readonly eventTypes = LIFECYCLE_EVENTS;

  constructor(private readonly follow: Pick<FollowOriginTicket, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!isLifecycleEvent(event.type)) return;
    const ticketId = this.ticketOf(event, event.type);
    if (ticketId === undefined) return;
    const result = await this.follow.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      originTicketId: ticketId,
      occurredAt: event.occurredAt,
      endedBy: { type: event.actor.type, id: event.actor.id },
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }

  /** The ticket the event changed, or `undefined` for a move that cannot end it nor undo its end. */
  private ticketOf(event: EventEnvelope, type: LifecycleEvent): string | undefined {
    const parsed = ticketingEventSchemas[type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    if (type === 'ticketing.ticket-status-changed') {
      const { from, to } = parsed.data as { from: string; to: string };
      if (!TRACKED.has(from) && !TRACKED.has(to)) return undefined;
    }
    return (parsed.data as { ticketId: string }).ticketId;
  }
}
