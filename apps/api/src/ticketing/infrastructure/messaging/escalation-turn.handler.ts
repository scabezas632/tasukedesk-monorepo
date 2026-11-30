import { escalationsEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { FollowEscalationTurn } from '../../application/follow-escalation-turn.js';

/** ADR-0055 §8: an escalation enters AWAITING_INFORMATION (the team asks the help desk) or leaves it (the help desk answers). */
const TURN_EVENTS = ['escalations.information-requested', 'escalations.information-provided'] as const;
type TurnEvent = (typeof TURN_EVENTS)[number];
const isTurnEvent = (type: string): type is TurnEvent => (TURN_EVENTS as readonly string[]).includes(type);

const REASON = 'escalation-turn';

/**
 * ADR-0125 §3: the turn of a ticket's escalation window changes when one of its escalations starts or stops waiting for the help desk. This only translates the
 * escalation's event into `FollowEscalationTurn` for the tickets it links, as the system (golden rule 3), caused by the event; the use case reads the window as
 * it is now, so a late or repeated event converges. Escalations closing need nothing here: they reach ticketing in their own unit of work (`EscalatedTickets`).
 * A payload that breaks its contract fails for good without being echoed; a stale write is thrown so that the dispatcher retries.
 */
export class EscalationTurnHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'ticketing-escalation-turn';
  readonly eventTypes = TURN_EVENTS;

  constructor(private readonly follow: Pick<FollowEscalationTurn, 'execute'>) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!isTurnEvent(event.type)) return;
    const parsed = escalationsEventSchemas[event.type].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const result = await this.follow.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: REASON },
      ticketIds: parsed.data.ticketIds,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (result.isErr()) throw result.unwrapErr();
  }
}
