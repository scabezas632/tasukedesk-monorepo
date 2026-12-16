import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Ticket } from '../domain/ticket.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { agentNames, standingOf } from './list-ticket-dependencies.js';
import type { InterlocutorView, TicketDependencyReadDeps, TicketStanding } from './list-ticket-dependencies.js';
import { originEndOf } from './follow-origin-ticket.js';
import type { OriginEndState } from '../domain/ticket-dependency.js';
import { loadTicket } from './load-ticket.js';

/** ADR-0154 §2: how the origin ticket stands as ended, and since when. */
export interface DependencyOriginEnd {
  readonly state: OriginEndState;
  readonly at: Date;
}

export interface DependencyOriginView {
  readonly number: string;
  readonly productId: string;
  readonly productName: string;
  readonly interlocutor: InterlocutorView;
  /** ADR-0154 §2: whether the origin ticket ended (solved, closed or discarded) and since when, for everyone who reads the dependent ticket; `null` while it has not. */
  readonly ended: DependencyOriginEnd | null;
  /** The origin ticket itself, only for whoever also reads it (ADR-0063); `null` for everyone else. */
  readonly ticket: ({ readonly ticketId: string; readonly subject: string | null } & TicketStanding) | null;
}

export interface GetTicketDependencyOriginQuery {
  readonly actor: ActorRef;
  /** The dependent ticket. */
  readonly ticketId: string;
}

/**
 * ADR-0154 §2: how the origin ticket ended, from its state NOW (never from what a dependency remembers): a discarded ticket since its discard, a SOLVED or CLOSED
 * one since it entered its current status. Another state is not an end.
 */
function endOf(origin: Ticket): DependencyOriginEnd | null {
  const state = originEndOf(origin.ticketState);
  if (state === null) return null;
  const snapshot = origin.toSnapshot();
  return { state, at: snapshot.state.type === TicketStateType.DISCARDED ? snapshot.state.discardedAt : snapshot.statusChangedAt };
}

/**
 * `GetTicketDependencyOrigin` (ADR-0110 §2, §4): a ticket an internal request opened says where it was born, to whoever reads IT: the origin ticket's number and
 * product, and the interlocutor now (who TI is talking to, «IMP-214 · Implementaciones»). The origin ticket itself (its id, subject and status) only for whoever
 * also reads the origin ticket: the rest of TI sees nothing of it, and nothing of its customer, ever (golden rule 7). `origin: null` for a ticket no request
 * opened. Whoever does not read the ticket is told it does not exist. It writes nothing.
 */
export class GetTicketDependencyOrigin {
  constructor(private readonly deps: TicketDependencyReadDeps) {}

  async execute(query: GetTicketDependencyOriginQuery): Promise<Result<{ readonly origin: DependencyOriginView | null }, TicketNotFoundError>> {
    const d = this.deps;
    const loaded = await loadTicket(d.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const dependent = loaded.unwrap();
    if (!d.access.canRead(query.actor, dependent)) return Err(new TicketNotFoundError());
    const dependency = await d.dependencies.findByDependentTicket(dependent.id);
    if (dependency.isNone()) return Ok({ origin: null });
    const found = await d.tickets.findById(dependency.unwrap().originTicketId);
    if (found.isNone()) return Ok({ origin: null }); // a ticket is never deleted: a dependency without its origin is data of another time
    const origin = found.unwrap();
    const { originProductId } = dependency.unwrap().toSnapshot();
    const interlocutorId = dependency.unwrap().interlocutorFor(origin.assigneeId);
    const readable = d.access.canRead(query.actor, origin);
    return Ok({
      origin: {
        number: origin.number,
        productId: originProductId,
        productName: await d.productNameOf(originProductId),
        ended: endOf(origin),
        interlocutor: { agentId: interlocutorId, displayName: await agentNames(d.agents)(interlocutorId) },
        ticket: readable ? { ticketId: origin.id, subject: origin.toSnapshot().subject, ...standingOf(origin) } : null,
      },
    });
  }
}
