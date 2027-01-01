import { isPrivacyOfficer } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isStatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { importedExternalId } from '../domain/ticket.js';
import { ImportSystem, isTicketPriority, isTicketSource } from '../domain/ticket-vocabulary.js';
import { customFieldFilterClauseOf, customFieldFiltersOf } from '../domain/ticket-custom-field-filter.js';
import type { CustomFieldFilter, CustomFieldFilterClause } from '../domain/ticket-custom-field-filter.js';
import { CustomFieldFilterNeedsProductError, InvalidTicketQueryError, TicketListNotAllowedError } from '../domain/ticketing.errors.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { EscalatedTicketsReader } from './ports/escalated-tickets.reader.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { AssigneeFilter, TicketListCriteria, TicketVisibilityScope } from './ports/ticket-list.reader.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaReadout } from './ticket-sla-readout.js';

/** A ticket number as people write it: the prefix in capitals, a dash, the sequence without zeros in front. */
const TICKET_NUMBER = /^[A-Z]{2,5}-[1-9][0-9]{0,14}$/;
/** ADR-0078 §5: a Zendesk ticket number: digits only, without zeros in front, so it is never a Tasuke number (a prefix of letters) nor the stored key. */
const ZENDESK_NUMBER = /^[1-9][0-9]{0,18}$/;
/** ADR-0042: what a filter by topic takes: that topic alone (the default) or the topic with its subtopics. */
const TOPIC_SCOPES: ReadonlySet<string> = new Set(['topic', 'subtree']);
/**
 * ADR-0074 §1: the sync roles a list filters by (ADR-0020, ADR-0055 §5), each found in a product by role and never by name. Ticketing knows them by these words only:
 * the catalog is the products context's. A closed set: the HTTP contract refuses any other word before it reaches the use case.
 */
export const LIST_SYNC_ROLES = ['INTERNAL_REVIEW', 'PENDING_COMMUNICATION', 'REOPEN', 'INFORMATION_REQUESTED'] as const;
export type ListSyncRole = (typeof LIST_SYNC_ROLES)[number];
/** The most distinct values one filter of the list takes: a few teams, topics or agents to combine, never a way around paging. */
export const MAX_FILTER_VALUES = 20;

/**
 * The values of a filter that takes several, each read by `read` and each once, in the order asked; `undefined` when the list is empty, longer than `MAX_FILTER_VALUES`
 * once without repeats, or has a value `read` refuses. `key` says when two values are the same.
 */
function valuesOf<T>(asked: readonly string[], read: (text: string) => T | undefined, key: (value: T) => string = String): readonly T[] | undefined {
  const values = new Map<string, T>();
  for (const text of asked) {
    const value = read(text);
    if (value === undefined) return undefined;
    values.set(key(value), values.get(key(value)) ?? value);
  }
  return values.size === 0 || values.size > MAX_FILTER_VALUES ? undefined : [...values.values()];
}

/** The filters of the agents' list as the caller typed them: what `GET /v1/tickets` and `GET /v1/tickets/status-counts` share (ADR-0064 §5). */
export interface TicketListFilterQuery {
  readonly productId?: string;
  /**
   * The filters that take several values (1 to `MAX_FILTER_VALUES`, a repeated one counted once): a ticket with ANY of the values of a filter, and EVERY filter given.
   * An empty list is refused, like a value that is not one.
   */
  readonly ownerTeamIds?: readonly string[];
  /** Categories of status (golden rule 5: the list asks for categories, never for the name of a status). */
  readonly statusCategories?: readonly string[];
  /**
   * ADR-0064 §5: one status, a column of the board. With `statusCategory` too, the status must be one of those categories in `productId` (which is then required to
   * tell), or the query is refused naming `statusId`.
   */
  readonly statusId?: string;
  /** Agents' ids, `me` (the agent who asks: the personal inbox) and `unassigned` (the queue nobody has taken), mixed at will. */
  readonly assignees?: readonly string[];
  /** The exact number people use (`IBU-1042`, in capitals). */
  readonly number?: string;
  /** ADR-0078 §5: the number an imported ticket had in Zendesk (`12345`): the ticket imported from Zendesk with it. */
  readonly zendeskNumber?: string;
  readonly priorities?: readonly string[];
  /** Where the tickets came from (`WEB`, `EMAIL`, `API`): any of them. */
  readonly sources?: readonly string[];
  readonly topicIds?: readonly string[];
  /** ADR-0042: `subtree` lists the tickets of each topic AND of every topic under it; `topic` (the default) only the ones of those topics. Needs a topic. */
  readonly topicScope?: string;
  /** The history of a company: the tickets whose snapshot has it (ADR-0032, updated). */
  readonly companyId?: string;
  /** The history of a customer: their tickets. */
  readonly contactId?: string;
  /** ADR-0091 §4: the tickets that have any of these tags of their own. */
  readonly tagIds?: readonly string[];
  /** ADR-0091 §4: the tickets whose company has any of these tags in the ticket's product. */
  readonly companyTagIds?: readonly string[];
  /** ADR-0173 §5: the tickets linked to this bulletin of Shirase, or `none`: the ones linked to none. */
  readonly bulletinId?: string;
  /** List the discarded tickets (ADR-0024) instead of the ones in a workflow. */
  readonly discarded?: boolean;
  /** ADR-0058 §4, «Vencidos»: only the tickets with a customer clock breached at the instant of the request. `false` is no filter. */
  readonly breached?: boolean;
  /** ADR-0074 §1, «SLA en riesgo»: only the tickets at risk (a quarter of a target or less left) or breached at the instant of the request. `false` is no filter. */
  readonly slaAtRisk?: boolean;
  /** ADR-0159 §6, «En riesgo»: only the tickets at risk and not breached at the instant of the request. `false` is no filter. */
  readonly slaAtRiskOnly?: boolean;
  /**
   * ADR-0128 §4: created at or after this instant, an ISO 8601 date and time with its offset (`2026-12-01T03:00:00Z`, `…-03:00`); a date alone is refused,
   * because it names no instant. With `createdTo`, before it (half-open).
   */
  readonly createdFrom?: string;
  /** ADR-0128 §4: created before this instant (excluded); after `createdFrom` when both are given. */
  readonly createdTo?: string;
  /** ADR-0128 §4: entered a SOLVED-category status for the last time (`solvedAt`) at or after this instant; a ticket reopened since then has none. */
  readonly solvedFrom?: string;
  /** ADR-0128 §4: entered a SOLVED-category status for the last time before this instant (excluded); after `solvedFrom` when both are given. */
  readonly solvedTo?: string;
  /** ADR-0074 §1: only the tickets in the status that holds this sync role in their product (`PENDING_COMMUNICATION`: «Pendientes de comunicar»). */
  readonly syncRole?: ListSyncRole;
  /**
   * ADR-0118 §10, Q9: clauses `<fieldId>:<op>:<value>` on the custom fields of `productId` (required with them, except for organization fields: ADR-0120 §8): `is` (SELECT, CHECKBOX), `includes` (MULTI_SELECT,
   * repeated: any of the options), `gte` / `lte` (NUMBER, DATE). Every clause applies; 1 to `MAX_FILTER_VALUES` of them.
   */
  readonly customFields?: readonly string[];
  /** ADR-0118 §10: the field ids whose values each row carries, for the columns of the inbox (1 to `MAX_FILTER_VALUES`). */
  readonly customFieldColumns?: readonly string[];
}

/** What an agent may list (ADR-0017), and whether they read the data that are frozen (ADR-0191 §5). */
export interface GrantedList {
  readonly scope: TicketVisibilityScope;
  readonly agentId: string;
  readonly readsFrozen: boolean;
}

/** The filters that ask for what a frozen ticket does not show: who it is of, their company and its tags, what its fields say and its number in the other help desk. */
const BY_WHAT_IS_WITHHELD = ['contactId', 'companyId', 'companyTagIds', 'customFields', 'zendeskNumber'] as const satisfies readonly (keyof TicketListFilterQuery)[];

/** What the store is asked, without the order, the position or the size of a page. */
export type ResolvedTicketFilters = Omit<TicketListCriteria, 'sort' | 'after' | 'limit'>;

/** ADR-0128 §4: an ISO 8601 date and time with its offset (`Z` or `±hh:mm`), seconds and fraction optional. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** The instant an ISO 8601 date and time names, if it is one: `undefined` for a date alone, a time without an offset or a value out of range. */
export function instantOf(value: string): Date | undefined {
  if (!ISO_INSTANT.test(value)) return undefined;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : new Date(at);
}

type RangeField = 'createdFrom' | 'createdTo' | 'solvedFrom' | 'solvedTo';

/** ADR-0128 §4: a half-open range as the store takes it, either end alone; an end at or before the start is refused naming the end. */
function rangeOf<F extends RangeField, T extends RangeField>(from: string | undefined, to: string | undefined, fromField: F, toField: T): Result<{ [K in F | T]?: Date }, InvalidTicketQueryError> {
  const start = from === undefined ? undefined : instantOf(from);
  if (from !== undefined && start === undefined) return Err(new InvalidTicketQueryError(fromField));
  const end = to === undefined ? undefined : instantOf(to);
  if (to !== undefined && end === undefined) return Err(new InvalidTicketQueryError(toField));
  if (start !== undefined && end !== undefined && end <= start) return Err(new InvalidTicketQueryError(toField));
  return Ok({ ...(start === undefined ? {} : { [fromField]: start }), ...(end === undefined ? {} : { [toField]: end }) } as { [K in F | T]?: Date });
}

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
    /**
     * ADR-0118 §10: the product's custom field catalog, to check each clause of a custom field filter against its field's type; ADR-0120 §8: the organization's, when no
     * product is asked. Without it, no field is known.
     */
    private readonly customFields: Pick<CustomFieldFormDirectory, 'catalogOf' | 'organizationCatalogOf'> = { catalogOf: () => Promise.resolve([]), organizationCatalogOf: () => Promise.resolve([]) },
  ) {}

  /** The scope of an agent's list, or a refusal: a list is for agents (docs/04 "Consultas"); a customer, a service and the system are refused. */
  scopeOf(actor: ActorRef): Result<GrantedList, TicketListNotAllowedError> {
    const scope = this.access.listScopeOf(actor);
    if (scope === undefined || actor.type !== 'AGENT') return Err(new TicketListNotAllowedError());
    return Ok({ scope, agentId: actor.agentId, readsFrozen: isPrivacyOfficer(actor) });
  }

  /**
   * The filters as the store takes them, with the scope they apply within; `undefined` when the scope lets nothing through (no role in any product), so nothing is read.
   * Every value is checked (and canonical) before anything is read; a refused one is named, never repeated.
   */
  async resolve(
    query: TicketListFilterQuery,
    granted: GrantedList,
  ): Promise<Result<ResolvedTicketFilters | undefined, InvalidTicketQueryError | CustomFieldFilterNeedsProductError>> {
    const typed = this.filtersOf(query, granted.agentId);
    if (typed.isErr()) return typed;
    const filters = typed.unwrap();
    const status = await this.checkStatus(filters);
    if (status.isErr()) return status;
    const checked = await this.customFieldFiltersOf(query.customFields, filters.productId);
    if (checked.isErr()) return checked;
    const customFields = checked.unwrap();
    if (granted.scope.memberProductIds.length === 0) return Ok(undefined); // no role in any product: nothing to read

    const topicIds = await this.topicIdsOf(filters.topicIds, query.topicScope);
    const narrowed = { ...filters, ...(topicIds === undefined ? {} : { topicIds }) };
    const scope = await this.historyScopeOf(granted.scope, narrowed);
    const statusIds = query.syncRole === undefined ? undefined : await this.holdersOf(query.syncRole, filters.productId === undefined ? granted.scope.memberProductIds : [filters.productId]);
    return Ok({
      ...narrowed,
      ...(query.breached === true ? { breachedAsOf: this.sla.now() } : {}),
      ...(query.slaAtRisk === true ? { slaAtRiskAsOf: this.sla.now() } : {}),
      ...(query.slaAtRiskOnly === true ? { slaAtRiskOnlyAsOf: this.sla.now() } : {}),
      ...(statusIds === undefined ? {} : { statusIds }),
      ...(customFields === undefined ? {} : { customFields }),
      ...(granted.readsFrozen || !BY_WHAT_IS_WITHHELD.some((filter) => query[filter] !== undefined) ? {} : { withoutFrozen: true as const }),
      scope,
    });
  }

  /**
   * ADR-0118 §10, Q9: the clauses of a custom field filter, checked against the catalog of the product asked for (one read of it): the operator must be one its field's
   * type takes and the value of that type. The refusals name `customField` and repeat no value.
   *
   * ADR-0120 §8: without a product, the clauses are checked against the organization's catalog (archived fields included), because an organization field has the same id
   * in every product that adopted it. It only narrows the scope: the products the agent sees stay the ones they see. A clause on any other field still needs the product
   * (a product's own field is known only to its catalog).
   */
  private async customFieldFiltersOf(asked: readonly string[] | undefined, productId: string | undefined): Promise<Result<readonly CustomFieldFilter[] | undefined, InvalidTicketQueryError | CustomFieldFilterNeedsProductError>> {
    if (asked === undefined) return Ok(undefined);
    const clauses = valuesOf<CustomFieldFilterClause>(asked, customFieldFilterClauseOf, (c) => `${c.fieldId}:${c.op}:${c.value}`);
    if (clauses === undefined) return Err(new InvalidTicketQueryError('customField'));
    const catalog = productId === undefined ? await this.customFields.organizationCatalogOf() : await this.customFields.catalogOf(productId);
    if (productId === undefined) {
      const organizationFields = new Set(catalog.map((field) => field.fieldId));
      if (!clauses.every((clause) => organizationFields.has(clause.fieldId))) return Err(new CustomFieldFilterNeedsProductError());
    }
    const filters = customFieldFiltersOf(clauses, catalog);
    return filters === undefined ? Err(new InvalidTicketQueryError('customField')) : Ok(filters);
  }

  /** ADR-0074 §1: the status that holds `role` in each of the products, found by role (golden rule 5); a product without one adds none, so none at all lists nothing. */
  private async holdersOf(role: ListSyncRole, productIds: readonly string[]): Promise<readonly string[]> {
    const holderOf = (productId: string) => {
      switch (role) {
        case 'PENDING_COMMUNICATION':
          return this.statuses.pendingCommunicationStatusOf(productId);
        case 'INTERNAL_REVIEW':
          return this.statuses.internalReviewStatusOf(productId);
        case 'REOPEN':
          return this.statuses.reopenStatusOf(productId);
        case 'INFORMATION_REQUESTED':
          return this.statuses.informationRequestedStatusOf(productId);
        default: {
          const unknown: never = role;
          throw new Error(`Unknown sync role: ${String(unknown)}`);
        }
      }
    };
    const holders = await Promise.all(productIds.map(holderOf));
    return holders.flatMap((holder) => (holder.isSome() ? [holder.unwrap().statusId] : []));
  }

  private filtersOf(query: TicketListFilterQuery, agentId: string): Result<Omit<ResolvedTicketFilters, 'scope'>, InvalidTicketQueryError> {
    const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
    if (query.productId !== undefined && productId === undefined) return Err(new InvalidTicketQueryError('productId'));
    // The refusals name the parameter of the query string (`ownerTeamId`, not `ownerTeamIds`): that is what the client sent.
    const ownerTeamIds = query.ownerTeamIds === undefined ? undefined : valuesOf(query.ownerTeamIds, canonicalUuid);
    if (query.ownerTeamIds !== undefined && ownerTeamIds === undefined) return Err(new InvalidTicketQueryError('ownerTeamId'));
    const statusCategories = query.statusCategories === undefined ? undefined : valuesOf(query.statusCategories, (text) => (isStatusCategory(text) ? text : undefined));
    if (query.statusCategories !== undefined && statusCategories === undefined) return Err(new InvalidTicketQueryError('statusCategory'));
    const statusId = query.statusId === undefined ? undefined : canonicalUuid(query.statusId);
    if (query.statusId !== undefined && statusId === undefined) return Err(new InvalidTicketQueryError('statusId'));
    const assignees = query.assignees === undefined ? undefined : valuesOf(query.assignees, (text) => this.assigneeOf(text, agentId), (a) => (a === 'UNASSIGNED' ? a : a.agentId));
    if (query.assignees !== undefined && assignees === undefined) return Err(new InvalidTicketQueryError('assignee'));
    if (query.number !== undefined && !TICKET_NUMBER.test(query.number)) return Err(new InvalidTicketQueryError('number'));
    // The key the import keeps (`zendesk:12345`, ADR-0078 §2) is what the partial unique index on `externalId` holds: the lookup is a point read within the scope.
    const zendeskKey = query.zendeskNumber === undefined || !ZENDESK_NUMBER.test(query.zendeskNumber) ? undefined : importedExternalId(ImportSystem.ZENDESK, query.zendeskNumber);
    if (query.zendeskNumber !== undefined && zendeskKey === undefined) return Err(new InvalidTicketQueryError('zendeskNumber'));
    const priorities = query.priorities === undefined ? undefined : valuesOf(query.priorities, (text) => (isTicketPriority(text) ? text : undefined));
    if (query.priorities !== undefined && priorities === undefined) return Err(new InvalidTicketQueryError('priority'));
    const sources = query.sources === undefined ? undefined : valuesOf(query.sources, (text) => (isTicketSource(text) ? text : undefined));
    if (query.sources !== undefined && sources === undefined) return Err(new InvalidTicketQueryError('source'));
    const topicIds = query.topicIds === undefined ? undefined : valuesOf(query.topicIds, canonicalUuid);
    if (query.topicIds !== undefined && topicIds === undefined) return Err(new InvalidTicketQueryError('topicId'));
    if (query.topicScope !== undefined && (topicIds === undefined || !TOPIC_SCOPES.has(query.topicScope))) return Err(new InvalidTicketQueryError('topicScope'));

    const companyId = query.companyId === undefined ? undefined : canonicalUuid(query.companyId);
    if (query.companyId !== undefined && companyId === undefined) return Err(new InvalidTicketQueryError('companyId'));
    const contactId = query.contactId === undefined ? undefined : canonicalUuid(query.contactId);
    if (query.contactId !== undefined && contactId === undefined) return Err(new InvalidTicketQueryError('contactId'));
    const tagIds = query.tagIds === undefined ? undefined : valuesOf(query.tagIds, canonicalUuid);
    if (query.tagIds !== undefined && tagIds === undefined) return Err(new InvalidTicketQueryError('tagId'));
    const companyTagIds = query.companyTagIds === undefined ? undefined : valuesOf(query.companyTagIds, canonicalUuid);
    if (query.companyTagIds !== undefined && companyTagIds === undefined) return Err(new InvalidTicketQueryError('companyTagId'));
    const bulletinId = query.bulletinId === 'none' ? null : query.bulletinId === undefined ? undefined : canonicalUuid(query.bulletinId);
    if (query.bulletinId !== undefined && bulletinId === undefined) return Err(new InvalidTicketQueryError('bulletinId'));
    const customFieldColumns = query.customFieldColumns === undefined ? undefined : valuesOf(query.customFieldColumns, canonicalUuid);
    if (query.customFieldColumns !== undefined && customFieldColumns === undefined) return Err(new InvalidTicketQueryError('customFieldColumn'));
    const created = rangeOf(query.createdFrom, query.createdTo, 'createdFrom', 'createdTo');
    if (created.isErr()) return created;
    const solved = rangeOf(query.solvedFrom, query.solvedTo, 'solvedFrom', 'solvedTo');
    if (solved.isErr()) return solved;

    return Ok({
      ...(productId === undefined ? {} : { productId }),
      ...(ownerTeamIds === undefined ? {} : { ownerTeamIds }),
      ...(statusCategories === undefined ? {} : { statusCategories }),
      ...(statusId === undefined ? {} : { statusId }),
      ...(assignees === undefined ? {} : { assignees }),
      ...(query.number === undefined ? {} : { number: query.number }),
      ...(zendeskKey === undefined ? {} : { imported: { from: ImportSystem.ZENDESK, externalId: zendeskKey } }),
      ...(priorities === undefined ? {} : { priorities }),
      ...(sources === undefined ? {} : { sources }),
      ...(topicIds === undefined ? {} : { topicIds }),
      ...(companyId === undefined ? {} : { companyId }),
      ...(contactId === undefined ? {} : { contactId }),
      ...(tagIds === undefined ? {} : { tagIds }),
      ...(companyTagIds === undefined ? {} : { companyTagIds }),
      ...(bulletinId === undefined ? {} : { bulletinId }),
      ...(customFieldColumns === undefined ? {} : { customFieldColumns }),
      ...(query.discarded === true ? { discarded: true } : {}),
      ...created.unwrap(),
      ...solved.unwrap(),
    });
  }

  /**
   * ADR-0064 §5: a status asked for with categories must be a status of one of those categories in the product asked for (archived or not: a ticket may still sit in an
   * archived one). Without a product nothing says which catalog to read, so the pair is refused rather than answered empty. A status alone needs no check: it only takes
   * tickets away.
   */
  private async checkStatus(filters: Omit<ResolvedTicketFilters, 'scope'>): Promise<Result<void, InvalidTicketQueryError>> {
    const { statusId, statusCategories, productId } = filters;
    if (statusId === undefined || statusCategories === undefined) return Ok(undefined);
    if (productId === undefined) return Err(new InvalidTicketQueryError('statusId'));
    const category = await this.statuses.categoryOf(productId, statusId);
    return category.isSome() && statusCategories.includes(category.unwrap()) ? Ok(undefined) : Err(new InvalidTicketQueryError('statusId'));
  }

  /**
   * ADR-0057 §4 with ADR-0055 §6: the history of a customer or of a company is the list with a filter, and it shows a specialist what they may READ: besides what the scope
   * lets them see, the tickets an escalation took to one of their teams, in a product where they hold a role (the rule of `TicketAccessPolicy.readerOf`). Only a history
   * widens it: the inbox and the queues keep the scope of the policy. The products the agent sees whole need nothing, so they are not asked: since ADR-0063 that is every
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
   * The topics a ticket may have to be listed (ADR-0042): the ones asked for, or, with `subtree`, each of them and every topic under it, which the products context knows: the union,
   * each topic once. A topic the tree does not know has no subtopics: the filter stays on it alone (and finds what has it, which is nothing for a topic that never existed).
   */
  private async topicIdsOf(asked: readonly string[] | undefined, topicScope: string | undefined): Promise<readonly string[] | undefined> {
    if (asked === undefined || topicScope !== 'subtree') return asked;
    const union = new Set<string>();
    for (const topicId of asked) {
      const subtree = await this.topics.subtreeOf(topicId);
      for (const id of subtree.length === 0 ? [topicId] : subtree) union.add(id);
    }
    return [...union];
  }

  private assigneeOf(text: string, agentId: string): AssigneeFilter | undefined {
    if (text === 'me') return { agentId };
    if (text === 'unassigned') return 'UNASSIGNED';
    const id = canonicalUuid(text);
    return id === undefined ? undefined : { agentId: id };
  }
}
