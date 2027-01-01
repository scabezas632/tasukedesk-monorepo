import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import { agentNames, standingOf } from './list-ticket-dependencies.js';
import type { InterlocutorView, TicketDependencyReadDeps, TicketStanding } from './list-ticket-dependencies.js';
import { originEndNow } from './follow-origin-ticket.js';
import type { OriginEndState } from '../domain/ticket-dependency.js';
import { loadTicket } from './load-ticket.js';
import { shownTicket } from './frozen-ticket.js';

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
  readonly ticket: ({ readonly ticketId: string; readonly subject: string | null } & TicketStanding & FrozenMark) | null;
}

export interface GetTicketDependencyOriginQuery {
  readonly actor: ActorRef;
  /** The dependent ticket. */
  readonly ticketId: string;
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
        ended: originEndNow(origin),
        interlocutor: { agentId: interlocutorId, displayName: await agentNames(d.agents)(interlocutorId) },
        ticket: readable ? { ticketId: origin.id, subject: shownTicket(query.actor, origin.toSnapshot()).subject, ...standingOf(origin), ...frozenMarkOf(query.actor, origin.toSnapshot()) } : null,
      },
    });
  }
}
