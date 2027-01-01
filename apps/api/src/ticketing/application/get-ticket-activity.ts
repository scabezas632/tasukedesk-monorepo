import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import { pageOf } from './list-tickets.js';
import { loadTicket } from './load-ticket.js';
import type { EscalatedTeamsReader } from './ports/escalated-teams.reader.js';
import type { ReadableEscalations } from './ports/readable-escalations.js';
import type { TicketActivityStore } from './ports/ticket-activity.store.js';
import type { TicketActivityEntry } from './ticket-activity.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { encodeTicketCursor } from './ticket-cursor.js';
import { readerOfTicket } from './ticket-reader.js';
import { withoutWords } from './ticket-history-words.js';

export interface GetTicketActivityQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** 1 to 100; 25 when it is not given. */
  readonly limit?: number | undefined;
  /** The `nextCursor` of the previous page. */
  readonly cursor?: string | undefined;
}

export interface TicketActivityPageView {
  readonly items: readonly TicketActivityEntry[];
  readonly nextCursor: string | null;
  /** ADR-0095 §5, §8: the number of each ticket the lines link to (`linkedTicketIdOf`), read now: events carry ids only. A ticket not found is left out. */
  readonly ticketNumbers: ReadonlyArray<{ readonly ticketId: string; readonly number: string }>;
}

/**
 * The other ticket a line links to by id: the origin of an opening, the new ticket of a split, the two ends of a move, the origin of an internal request (ADR-0154 §2). Its number is shown to whoever reads this
 * history, even of a ticket they cannot open (ADR-0095 §5: «Movido a XYZ-12», whose link answers 404 to them).
 */
const linkedTicketIdOf = (entry: TicketActivityEntry): string | null => {
  const { fact } = entry;
  switch (fact.type) {
    case 'TICKET_OPENED':
      return fact.originTicketId;
    case 'TICKET_SPLIT':
      return fact.newTicketId;
    case 'TICKET_MOVED_TO_PRODUCT':
      return fact.toTicketId;
    case 'TICKET_MOVED_FROM_PRODUCT':
      return fact.fromTicketId;
    case 'ORIGIN_TICKET_RESOLVED':
    case 'ORIGIN_TICKET_CLOSED':
    case 'ORIGIN_TICKET_DISCARDED':
    case 'ORIGIN_TICKET_REOPENED':
      return fact.originTicketId;
    default:
      return null;
  }
};

export interface GetTicketActivityDeps {
  readonly tickets: TicketRepository;
  readonly access: TicketAccessPolicy;
  readonly activity: TicketActivityStore;
  readonly escalations: ReadableEscalations;
  /** The teams the escalations of a ticket are at (ADR-0055 §6); without it, nobody reads a ticket through an escalation. */
  readonly escalatedTeams?: EscalatedTeamsReader | undefined;
}

/**
 * ADR-0067 §4, §7: the history of a ticket, newest first, a page at a time. Agents only: whoever does not read the ticket by the rule of `GetTicket` (a customer
 * and a product backend included) gets the same "not found". The facts of the ticket are seen by whoever reads it; the facts of an escalation only by whoever may
 * read that escalation (the rule of the escalations of a ticket), which is part of the store's filter, never applied after reading a page. The cursor is the
 * instant and the event id of the last line shown: opaque and unsigned, it only chooses where to start.
 */
export class GetTicketActivity {
  constructor(private readonly deps: GetTicketActivityDeps) {}

  async execute(query: GetTicketActivityQuery): Promise<Result<TicketActivityPageView, TicketNotFoundError | InvalidTicketQueryError>> {
    if (query.actor.type !== 'AGENT') return Err(new TicketNotFoundError());
    const loaded = await loadTicket(this.deps.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    if ((await readerOfTicket(this.deps.access, this.deps.escalatedTeams, query.actor, ticket)).isNone()) return Err(new TicketNotFoundError());
    const page = pageOf({ ...(query.limit === undefined ? {} : { limit: query.limit }), ...(query.cursor === undefined ? {} : { cursor: query.cursor }) });
    if (page.isErr()) return page;
    const { limit, after } = page.unwrap();
    const named = await this.deps.activity.escalationIdsOf(ticket.id);
    const escalationIds = named.length === 0 ? [] : await this.deps.escalations.readableOf(query.actor, named);
    const rows = await this.deps.activity.page({ ticketId: ticket.id, limit: limit + 1, after: after === undefined ? undefined : { occurredAt: after.createdAt, eventId: after.id }, escalationIds });
    const items = isWithheldFrom(query.actor, ticket.toSnapshot()) ? rows.slice(0, limit).map(withoutWords) : rows.slice(0, limit); // ADR-0191 §5
    const last = items.at(-1);
    const linked = [...new Set(items.flatMap((entry) => linkedTicketIdOf(entry) ?? []))];
    const ticketNumbers = linked.length === 0 ? [] : (await this.deps.tickets.findByIds(linked)).map((other) => ({ ticketId: other.id, number: other.number }));
    return Ok({ items, nextCursor: rows.length > limit && last !== undefined ? encodeTicketCursor({ createdAt: last.occurredAt, id: last.eventId }) : null, ticketNumbers });
  }
}
