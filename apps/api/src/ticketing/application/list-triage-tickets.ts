import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { PRIORITY_RANK } from '../domain/ticket-vocabulary.js';
import { InvalidTicketQueryError } from '../domain/ticketing.errors.js';
import { TriageNotAllowedError } from '../domain/triage.errors.js';
import { shownTriageRow } from './frozen-ticket.js';
import { pageOf } from './list-tickets.js';
import type { TriageQueueReader, TriageTicketRow } from './ports/triage-queue.reader.js';
import { decodeListCursor, encodeListCursor } from './ticket-cursor.js';
import { NO_SLA_DUE } from '../domain/ticket-sla.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ListTriageTicketsQuery {
  readonly actor: ActorRef;
  /** Tickets per page, from 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface TriagePage {
  readonly items: ReadonlyArray<TriageTicketRow & FrozenMark>;
  readonly nextCursor: string | null;
}

/**
 * The triage queue of the organization (ADR-0018), for every agent with a team (ADR-0051): the tickets that have no product, in the `triage` order of the inbox (URGENT
 * first, then the longest wait), a page at a time. The cursor is the one of the agents' list under the `triage` sort (its instant is the last activity), so a cursor of
 * another sort is refused. Like that sort, a page is not a snapshot: a message moves a ticket. It writes nothing.
 */
export class ListTriageTickets {
  constructor(
    private readonly queue: TriageQueueReader,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: ListTriageTicketsQuery): Promise<Result<TriagePage, TriageNotAllowedError | InvalidTicketQueryError>> {
    if (!this.access.canWorkTriage(query.actor)) return Err(new TriageNotAllowedError());
    const paged = pageOf(query.limit === undefined ? {} : { limit: query.limit });
    if (paged.isErr()) return paged;
    const { limit } = paged.unwrap();
    let after: { createdAt: Date; id: string; priorityRank: number } | undefined;
    if (query.cursor !== undefined) {
      const cursor = decodeListCursor(query.cursor);
      const decoded = cursor.isSome() ? cursor.unwrap() : undefined;
      if (decoded === undefined || decoded.sort !== 'triage' || decoded.priorityRank === undefined) return Err(new InvalidTicketQueryError('cursor'));
      after = { createdAt: decoded.createdAt, id: decoded.id, priorityRank: decoded.priorityRank };
    }
    const rows = await this.queue.page({ limit: limit + 1, ...(after === undefined ? {} : { after }) });
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return Ok({
      items: items.map((row) => ({ ...shownTriageRow(query.actor, row), ...frozenMarkOf(query.actor, row) })), // ADR-0191 §5
      // A ticket in triage has no product and so no SLA clock: its due key is the one of a ticket without a running clock (ADR-0058 §4).
      nextCursor:
        rows.length > limit && last !== undefined ? encodeListCursor({ sort: 'triage', createdAt: last.lastMessageAt, id: last.id, priorityRank: PRIORITY_RANK[last.priority], slaDueKey: NO_SLA_DUE }) : null,
    });
  }
}
