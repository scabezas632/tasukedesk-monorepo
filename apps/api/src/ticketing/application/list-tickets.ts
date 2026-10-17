import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { PRIORITY_RANK, isTicketPriority } from '../domain/ticket-vocabulary.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { EscalatedTicketsReader } from './ports/escalated-tickets.reader.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { AssigneeFilter, TicketListCriteria, TicketListReader, TicketListRow, TicketVisibilityScope } from './ports/ticket-list.reader.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import { decodeListCursor, decodeTicketCursor, encodeListCursor, isTicketSort } from './ticket-cursor.js';
import type { TicketCursor, TicketSort } from './ticket-cursor.js';
import { slaDueKeyOf } from '../domain/ticket-sla.js';
import type { TicketSlaReadout, TicketSlaView } from './ticket-sla-readout.js';

/** A ticket number as people write it: the prefix in capitals, a dash, the sequence without zeros in front. */
const TICKET_NUMBER = /^[A-Z]{2,5}-[1-9][0-9]{0,14}$/;
type ListCursorWithRank = TicketCursor & { readonly priorityRank?: number; readonly slaDueKey?: Date };
/** ADR-0042: what a filter by topic takes: that topic alone (the default) or the topic with its subtopics. */
const TOPIC_SCOPES: ReadonlySet<string> = new Set(['topic', 'subtree']);

/** Where a row sits in the order of `sort`: what a cursor carries and what a walk continues after. `triage` orders by the nearest due instant and the last activity. */
const positionOf = (sort: TicketSort, row: TicketListRow): ListCursorWithRank => ({
  createdAt: sort === 'triage' ? row.lastMessageAt : row.createdAt,
  id: row.id,
  ...(sort === 'priority' || sort === 'triage' ? { priorityRank: PRIORITY_RANK[row.priority] } : {}),
  ...(sort === 'triage' ? { slaDueKey: slaDueKeyOf(row.sla) } : {}),
});

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export interface ListTicketsQuery {
  /** An agent, authenticated with a Tasuke access token. A list is for agents. */
  readonly actor: ActorRef;
  readonly productId?: string;
  readonly ownerTeamId?: string;
  /** One of the six categories of status (golden rule 5: the list asks for categories, never for the name of a status). */
  readonly statusCategory?: string;
  /**
   * ADR-0064 §5: one status, a column of the board. With `statusCategory` too, the status must be one of that category in `productId` (which is then required to tell),
   * or the query is refused naming `statusId`.
   */
  readonly statusId?: string;
  /** An agent's id, `me` (the agent who asks: the personal inbox) or `unassigned` (the queue nobody has taken). */
  readonly assignee?: string;
  /** `newest` (the default), `oldest`, `priority` (URGENT first, the newest first within each) or `triage` (URGENT first, the longest wait first within each). Each has cursors of its own. */
  readonly sort?: string;
  /** The exact number people use (`IBU-1042`, in capitals). */
  readonly number?: string;
  readonly priority?: string;
  readonly topicId?: string;
  /** ADR-0042: `subtree` lists the tickets of the topic AND of every topic under it; `topic` (the default) only the ones of that topic. Needs a `topicId`. */
  readonly topicScope?: string;
  /** The history of a company: the tickets whose snapshot has it (ADR-0032, updated). */
  readonly companyId?: string;
  /** The history of a customer: their tickets. */
  readonly contactId?: string;
  /** List the discarded tickets (ADR-0024) instead of the ones in a workflow. */
  readonly discarded?: boolean;
  /** ADR-0058 §4, «Vencidos»: only the tickets with a customer clock breached at the instant of the request. `false` is no filter. */
  readonly breached?: boolean;
  /** Tickets per page, from 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

/** A row of the list as the agent gets it: the ticket, and its SLA read at the instant of the request (ADR-0058 §4) when it shows one. */
export type TicketListItem = Omit<TicketListRow, 'sla'> & { readonly sla?: TicketSlaView };

export interface TicketPage {
  readonly items: readonly TicketListItem[];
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
 *
 * The order is `sort` (A5): `newest` by default, `oldest`, `priority`, or `triage` (priority, then the nearest due instant of a running SLA clock, then the longest wait,
 * ADR-0058 §4); each is its own keyset and its cursor carries it, so a cursor of one sort is refused under another. The
 * exact `number`, the `priority` and the `topic` (alone, or with its subtopics: `topicScope=subtree`, ADR-0042) only take tickets away; `discarded` lists the discarded tickets instead (ADR-0024), with the same scope.
 * `breached` keeps the tickets breached at the instant of the request, and every row carries its SLA read at that instant (ADR-0058 §4), unless the product's SLA is off now.
 */
export class ListTickets {
  constructor(
    private readonly reader: TicketListReader,
    private readonly topics: TopicDirectory,
    private readonly access: TicketAccessPolicy,
    /** ADR-0055 §6: which tickets an escalation took to the agent's teams, for the history of a customer or a company (ADR-0057 §4). */
    private readonly escalations: EscalatedTicketsReader,
    /** ADR-0058 §4: the SLA of each row and the instant «Vencidos» compares with. */
    private readonly sla: TicketSlaReadout,
    /** ADR-0064 §5: the category of a status, to refuse a status filter that contradicts the category filter. */
    private readonly statuses: StatusDirectory,
  ) {}

  async execute(query: ListTicketsQuery): Promise<Result<TicketPage, ListTicketsError>> {
    const listScope = this.access.listScopeOf(query.actor);
    if (listScope === undefined || query.actor.type !== 'AGENT') return Err(new TicketListNotAllowedError());
    const criteria = this.criteriaOf(query, query.actor.agentId);
    if (criteria.isErr()) return criteria;
    const status = await this.checkStatus(criteria.unwrap());
    if (status.isErr()) return status;
    if (listScope.memberProductIds.length === 0) return Ok({ items: [], nextCursor: null }); // no role in any product: nothing to read

    const { limit, ...rest } = criteria.unwrap();
    const topicIds = await this.topicIdsOf(rest.topicIds, query.topicScope);
    const filters = { ...rest, ...(topicIds === undefined ? {} : { topicIds }) };
    const scope = await this.historyScopeOf(listScope, filters);
    const rows = await this.reader.page({ ...filters, ...(query.breached === true ? { breachedAsOf: this.sla.now() } : {}), scope, limit: limit + 1 });
    const shown = rows.slice(0, limit);
    const last = shown[shown.length - 1];
    const sort = rest.sort ?? 'newest';
    const slaOf = await this.sla.viewerFor(shown.flatMap((row) => (row.sla === null ? [] : [row.productId])));
    const items = shown.map(({ sla, ...row }): TicketListItem => {
      const view = slaOf(row.productId, sla);
      return view === undefined ? row : { ...row, sla: view };
    });
    return Ok({ items, nextCursor: rows.length > limit && last !== undefined ? encodeListCursor({ sort, ...positionOf(sort, last) }) : null });
  }

  /**
   * ADR-0057 §4 with ADR-0055 §6: the history of a customer or of a company is the list with a filter, and it shows a specialist what they may READ: besides what the scope
   * lets them see, the tickets an escalation took to one of their teams, in a product where they hold a role (the rule of `TicketAccessPolicy.readerOf`). Only a history
   * widens it: the inbox and the queues keep the scope of `viewerOf`. The products the agent supervises need nothing (they see every ticket of them), so they are not asked.
   *
   * Bounded and exact (B8, R3 review): the escalations are asked ONCE, by the agent's teams, those products and the customer or company of the history (an indexed
   * read of that customer's escalations, never a list of their tickets), and the page is one query over the scope widened with that set and every filter of the
   * query, in the order of the list after the cursor. Its cost follows the escalations of that customer, never their number of tickets nor other customers.
   */
  private async historyScopeOf(scope: TicketVisibilityScope, filters: Omit<TicketListCriteria, 'scope' | 'limit'>): Promise<TicketVisibilityScope> {
    if ((filters.contactId === undefined && filters.companyId === undefined) || scope.teamIds.length === 0) return scope;
    const productIds = scope.memberProductIds.filter((productId) => !scope.supervisedProductIds.includes(productId));
    if (productIds.length === 0) return scope;
    const customer = { ...(filters.contactId === undefined ? {} : { contactId: filters.contactId }), ...(filters.companyId === undefined ? {} : { companyId: filters.companyId }) };
    const escalated = await this.escalations.ticketIdsEscalatedTo(scope.teamIds, productIds, customer);
    return escalated.length === 0 ? scope : { ...scope, readableTicketIds: escalated };
  }

  private criteriaOf(query: ListTicketsQuery, agentId: string): Result<Omit<TicketListCriteria, 'scope'>, InvalidTicketQueryError> {
    if (query.sort !== undefined && !isTicketSort(query.sort)) return Err(new InvalidTicketQueryError('sort'));
    const sort: TicketSort = (query.sort ?? 'newest');
    const paged = pageOf(query.limit === undefined ? {} : { limit: query.limit });
    if (paged.isErr()) return paged;
    const { limit } = paged.unwrap();
    let after: ListCursorWithRank | undefined;
    if (query.cursor !== undefined) {
      const cursor = decodeListCursor(query.cursor);
      if (cursor.isNone() || cursor.unwrap().sort !== sort) return Err(new InvalidTicketQueryError('cursor')); // a cursor of another sort is not this list's
      const { createdAt, id, priorityRank, slaDueKey } = cursor.unwrap();
      after = { createdAt, id, ...(priorityRank === undefined ? {} : { priorityRank }), ...(slaDueKey === undefined ? {} : { slaDueKey }) };
    }
    const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
    if (query.productId !== undefined && productId === undefined) return Err(new InvalidTicketQueryError('productId'));
    const ownerTeamId = query.ownerTeamId === undefined ? undefined : canonicalUuid(query.ownerTeamId);
    if (query.ownerTeamId !== undefined && ownerTeamId === undefined) return Err(new InvalidTicketQueryError('ownerTeamId'));
    if (query.statusCategory !== undefined && !isStatusCategory(query.statusCategory)) return Err(new InvalidTicketQueryError('statusCategory'));
    const statusId = query.statusId === undefined ? undefined : canonicalUuid(query.statusId);
    if (query.statusId !== undefined && statusId === undefined) return Err(new InvalidTicketQueryError('statusId'));
    const assignee = query.assignee === undefined ? undefined : this.assigneeOf(query.assignee, agentId);
    if (query.assignee !== undefined && assignee === undefined) return Err(new InvalidTicketQueryError('assignee'));
    if (query.number !== undefined && !TICKET_NUMBER.test(query.number)) return Err(new InvalidTicketQueryError('number'));
    if (query.priority !== undefined && !isTicketPriority(query.priority)) return Err(new InvalidTicketQueryError('priority'));
    const topicId = query.topicId === undefined ? undefined : canonicalUuid(query.topicId);
    if (query.topicId !== undefined && topicId === undefined) return Err(new InvalidTicketQueryError('topicId'));
    if (query.topicScope !== undefined && (topicId === undefined || !TOPIC_SCOPES.has(query.topicScope))) return Err(new InvalidTicketQueryError('topicScope'));

    const companyId = query.companyId === undefined ? undefined : canonicalUuid(query.companyId);
    if (query.companyId !== undefined && companyId === undefined) return Err(new InvalidTicketQueryError('companyId'));
    const contactId = query.contactId === undefined ? undefined : canonicalUuid(query.contactId);
    if (query.contactId !== undefined && contactId === undefined) return Err(new InvalidTicketQueryError('contactId'));

    return Ok({
      limit,
      sort,
      ...(after === undefined ? {} : { after }),
      ...(productId === undefined ? {} : { productId }),
      ...(ownerTeamId === undefined ? {} : { ownerTeamId }),
      ...(query.statusCategory === undefined ? {} : { statusCategory: query.statusCategory }),
      ...(statusId === undefined ? {} : { statusId }),
      ...(assignee === undefined ? {} : { assignee }),
      ...(query.number === undefined ? {} : { number: query.number }),
      ...(query.priority === undefined ? {} : { priority: query.priority }),
      ...(topicId === undefined ? {} : { topicIds: [topicId] }),
      ...(companyId === undefined ? {} : { companyId }),
      ...(contactId === undefined ? {} : { contactId }),
      ...(query.discarded === true ? { discarded: true } : {}),
    });
  }

  /**
   * ADR-0064 §5: a status asked for with a category must be a status of that category in the product asked for (archived or not: a ticket may still sit in an archived one).
   * Without a product nothing says which catalog to read, so the pair is refused rather than answered empty. A status alone needs no check: it only takes tickets away.
   */
  private async checkStatus(criteria: Omit<TicketListCriteria, 'scope'>): Promise<Result<void, InvalidTicketQueryError>> {
    const { statusId, statusCategory, productId } = criteria;
    if (statusId === undefined || statusCategory === undefined) return Ok(undefined);
    if (productId === undefined) return Err(new InvalidTicketQueryError('statusId'));
    const category = await this.statuses.categoryOf(productId, statusId);
    return category.isSome() && category.unwrap() === statusCategory ? Ok(undefined) : Err(new InvalidTicketQueryError('statusId'));
  }

  /**
   * The topics a ticket may have to be listed (ADR-0042): the one asked for, or, with `subtree`, it and every topic under it, which the products context knows. A topic the tree does
   * not know has no subtopics: the filter stays on it alone (and finds what has it, which is nothing for a topic that never existed).
   */
  private async topicIdsOf(asked: readonly string[] | undefined, topicScope: string | undefined): Promise<readonly string[] | undefined> {
    const [topicId] = asked ?? [];
    if (topicId === undefined || topicScope !== 'subtree') return asked;
    const subtree = await this.topics.subtreeOf(topicId);
    return subtree.length === 0 ? [topicId] : subtree;
  }

  private assigneeOf(text: string, agentId: string): AssigneeFilter | undefined {
    if (text === 'me') return { agentId };
    if (text === 'unassigned') return 'UNASSIGNED';
    const id = canonicalUuid(text);
    return id === undefined ? undefined : { agentId: id };
  }
}
