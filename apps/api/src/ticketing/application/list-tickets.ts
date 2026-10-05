import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { AssigneeFilter, TicketListCriteria, TicketListReader, TicketListRow } from './ports/ticket-list.reader.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { decodeTicketCursor, encodeTicketCursor } from './ticket-cursor.js';
import type { TicketCursor } from './ticket-cursor.js';

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export interface ListTicketsQuery {
  /** An agent, authenticated with a Tasuke access token. A list is for agents. */
  readonly actor: ActorRef;
  readonly productId?: string;
  readonly ownerTeamId?: string;
  /** One of the six categories of status (golden rule 5: the list asks for categories, never for the name of a status). */
  readonly statusCategory?: string;
  /** An agent's id, `me` (the agent who asks: the personal inbox) or `unassigned` (the queue nobody has taken). */
  readonly assignee?: string;
  /** Tickets per page, from 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface TicketPage {
  readonly items: readonly TicketListRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListTicketsError = TicketListNotAllowedError | InvalidTicketQueryError;

/** The size of a page (1 to 100, 25 by default) and where it starts: the two things the list of the agents and "my tickets" of a customer share. */
export function pageOf(query: { readonly limit?: number; readonly cursor?: string }): Result<{ limit: number; after: TicketCursor | undefined }, InvalidTicketQueryError> {
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) return Err(new InvalidTicketQueryError('limit'));
  if (query.cursor === undefined) return Ok({ limit, after: undefined });
  const cursor = decodeTicketCursor(query.cursor);
  return cursor.isNone() ? Err(new InvalidTicketQueryError('cursor')) : Ok({ limit, after: cursor.unwrap() });
}

/**
 * "Consultas" of docs/04 (the personal inbox, the queue of a team): the tickets an agent may see, newest first, a page at a time. What an agent
 * may see is the rule of `TicketAccessPolicy` written as a scope (ADR-0017, ADR-0025) and it is part of the QUERY: what they may not see is never
 * read, so nothing is filtered afterwards and a page cannot leak by being short. The filters only take tickets away from that. The pages are keyset
 * pages on `(createdAt, id)`, which no write changes, so a ticket that is assigned or answered between two pages does not move them. A page is
 * at most 100 tickets and it asks the store for one more than it shows, to know whether there is a next page. It writes nothing.
 */
export class ListTickets {
  constructor(
    private readonly reader: TicketListReader,
    private readonly access: TicketAccessPolicy,
  ) {}

  async execute(query: ListTicketsQuery): Promise<Result<TicketPage, ListTicketsError>> {
    const scope = this.access.listScopeOf(query.actor);
    if (scope === undefined || query.actor.type !== 'AGENT') return Err(new TicketListNotAllowedError());
    const criteria = this.criteriaOf(query, query.actor.agentId);
    if (criteria.isErr()) return criteria;
    if (scope.memberProductIds.length === 0) return Ok({ items: [], nextCursor: null }); // no role in any product: nothing to read

    const { limit, ...rest } = criteria.unwrap();
    const rows = await this.reader.page({ ...rest, scope, limit: limit + 1 });
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return Ok({ items, nextCursor: rows.length > limit && last !== undefined ? encodeTicketCursor({ createdAt: last.createdAt, id: last.id }) : null });
  }

  private criteriaOf(query: ListTicketsQuery, agentId: string): Result<Omit<TicketListCriteria, 'scope'>, InvalidTicketQueryError> {
    const paged = pageOf(query);
    if (paged.isErr()) return paged;
    const { limit, after } = paged.unwrap();
    const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
    if (query.productId !== undefined && productId === undefined) return Err(new InvalidTicketQueryError('productId'));
    const ownerTeamId = query.ownerTeamId === undefined ? undefined : canonicalUuid(query.ownerTeamId);
    if (query.ownerTeamId !== undefined && ownerTeamId === undefined) return Err(new InvalidTicketQueryError('ownerTeamId'));
    if (query.statusCategory !== undefined && !isStatusCategory(query.statusCategory)) return Err(new InvalidTicketQueryError('statusCategory'));
    const assignee = query.assignee === undefined ? undefined : this.assigneeOf(query.assignee, agentId);
    if (query.assignee !== undefined && assignee === undefined) return Err(new InvalidTicketQueryError('assignee'));

    return Ok({
      limit,
      ...(after === undefined ? {} : { after }),
      ...(productId === undefined ? {} : { productId }),
      ...(ownerTeamId === undefined ? {} : { ownerTeamId }),
      ...(query.statusCategory === undefined ? {} : { statusCategory: query.statusCategory }),
      ...(assignee === undefined ? {} : { assignee }),
    });
  }

  private assigneeOf(text: string, agentId: string): AssigneeFilter | undefined {
    if (text === 'me') return { agentId };
    if (text === 'unassigned') return 'UNASSIGNED';
    const id = canonicalUuid(text);
    return id === undefined ? undefined : { agentId: id };
  }
}
