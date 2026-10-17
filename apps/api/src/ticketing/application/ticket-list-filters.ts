import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isTicketPriority } from '../domain/ticket-vocabulary.js';
import { InvalidTicketQueryError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { EscalatedTicketsReader } from './ports/escalated-tickets.reader.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { AssigneeFilter, TicketListCriteria, TicketVisibilityScope } from './ports/ticket-list.reader.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaReadout } from './ticket-sla-readout.js';

/** A ticket number as people write it: the prefix in capitals, a dash, the sequence without zeros in front. */
const TICKET_NUMBER = /^[A-Z]{2,5}-[1-9][0-9]{0,14}$/;
/** ADR-0042: what a filter by topic takes: that topic alone (the default) or the topic with its subtopics. */
const TOPIC_SCOPES: ReadonlySet<string> = new Set(['topic', 'subtree']);

/** The filters of the agents' list as the caller typed them: what `GET /v1/tickets` and `GET /v1/tickets/status-counts` share (ADR-0064 §5). */
export interface TicketListFilterQuery {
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
}

/** What the store is asked, without the order, the position or the size of a page. */
export type ResolvedTicketFilters = Omit<TicketListCriteria, 'sort' | 'after' | 'limit'>;

/**
 * The read scope and the filters of the agents' list, in ONE place for every read that must show the same tickets (ADR-0064 §5: the list and the counts of the board).
 * What an agent may see is the rule of `TicketAccessPolicy` written as a scope (ADR-0017, ADR-0025) and it becomes part of the QUERY: nothing is filtered after reading,
 * so a count can never hold a ticket the list would not show. The filters only take tickets away from that scope; the history of a customer or a company widens it with
 * the tickets escalated to the agent's teams (ADR-0057 §4), as the list does.
 */
export class TicketListFilters {
  constructor(
    private readonly topics: TopicDirectory,
    private readonly access: TicketAccessPolicy,
    /** ADR-0055 §6: which tickets an escalation took to the agent's teams, for the history of a customer or a company (ADR-0057 §4). */
    private readonly escalations: EscalatedTicketsReader,
    /** ADR-0064 §5: the category of a status, to refuse a status filter that contradicts the category filter. */
    private readonly statuses: StatusDirectory,
    /** ADR-0058 §4: the instant «Vencidos» compares with. */
    private readonly sla: TicketSlaReadout,
  ) {}

  /** The scope of an agent's list, or a refusal: a list is for agents (docs/04 "Consultas"); a customer, a service and the system are refused. */
  scopeOf(actor: ActorRef): Result<{ readonly scope: TicketVisibilityScope; readonly agentId: string }, TicketListNotAllowedError> {
    const scope = this.access.listScopeOf(actor);
    if (scope === undefined || actor.type !== 'AGENT') return Err(new TicketListNotAllowedError());
    return Ok({ scope, agentId: actor.agentId });
  }

  /**
   * The filters as the store takes them, with the scope they apply within; `undefined` when the scope lets nothing through (no role in any product), so nothing is read.
   * Every value is checked (and canonical) before anything is read; a refused one is named, never repeated.
   */
  async resolve(query: TicketListFilterQuery, granted: { readonly scope: TicketVisibilityScope; readonly agentId: string }): Promise<Result<ResolvedTicketFilters | undefined, InvalidTicketQueryError>> {
    const typed = this.filtersOf(query, granted.agentId);
    if (typed.isErr()) return typed;
    const filters = typed.unwrap();
    const status = await this.checkStatus(filters);
    if (status.isErr()) return status;
    if (granted.scope.memberProductIds.length === 0) return Ok(undefined); // no role in any product: nothing to read

    const topicIds = await this.topicIdsOf(filters.topicIds, query.topicScope);
    const narrowed = { ...filters, ...(topicIds === undefined ? {} : { topicIds }) };
    const scope = await this.historyScopeOf(granted.scope, narrowed);
    return Ok({ ...narrowed, ...(query.breached === true ? { breachedAsOf: this.sla.now() } : {}), scope });
  }

  private filtersOf(query: TicketListFilterQuery, agentId: string): Result<Omit<ResolvedTicketFilters, 'scope'>, InvalidTicketQueryError> {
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
  private async checkStatus(filters: Omit<ResolvedTicketFilters, 'scope'>): Promise<Result<void, InvalidTicketQueryError>> {
    const { statusId, statusCategory, productId } = filters;
    if (statusId === undefined || statusCategory === undefined) return Ok(undefined);
    if (productId === undefined) return Err(new InvalidTicketQueryError('statusId'));
    const category = await this.statuses.categoryOf(productId, statusId);
    return category.isSome() && category.unwrap() === statusCategory ? Ok(undefined) : Err(new InvalidTicketQueryError('statusId'));
  }

  /**
   * ADR-0057 §4 with ADR-0055 §6: the history of a customer or of a company is the list with a filter, and it shows a specialist what they may READ: besides what the scope
   * lets them see, the tickets an escalation took to one of their teams, in a product where they hold a role (the rule of `TicketAccessPolicy.readerOf`). Only a history
   * widens it: the inbox and the queues keep the scope of the policy. The products the agent sees whole need nothing, so they are not asked: since ADR-0062 that is every
   * product where they hold a role, so this widens a scope only for a product it would see by team, which the policy no longer builds.
   *
   * Bounded and exact (B8, R3 review): the escalations are asked ONCE, by the agent's teams, those products and the customer or company of the history (an indexed
   * read of that customer's escalations, never a list of their tickets), and the page is one query over the scope widened with that set and every filter of the
   * query, in the order of the list after the cursor. Its cost follows the escalations of that customer, never their number of tickets nor other customers.
   */
  private async historyScopeOf(scope: TicketVisibilityScope, filters: Omit<ResolvedTicketFilters, 'scope'>): Promise<TicketVisibilityScope> {
    if ((filters.contactId === undefined && filters.companyId === undefined) || scope.teamIds.length === 0) return scope;
    const productIds = scope.memberProductIds.filter((productId) => !scope.wholeProductIds.includes(productId));
    if (productIds.length === 0) return scope;
    const customer = { ...(filters.contactId === undefined ? {} : { contactId: filters.contactId }), ...(filters.companyId === undefined ? {} : { companyId: filters.companyId }) };
    const escalated = await this.escalations.ticketIdsEscalatedTo(scope.teamIds, productIds, customer);
    return escalated.length === 0 ? scope : { ...scope, readableTicketIds: escalated };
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
