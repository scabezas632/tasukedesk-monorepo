import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ImportedSource } from '../../domain/ticket.js';
import type { DiscardReason, ImportSystem, TicketOriginKind, TicketPriority, TicketSource } from '../../domain/ticket-vocabulary.js';
import type { TicketSlaSnapshot } from '../../domain/ticket-sla.js';
import type { CustomFieldFilter } from '../../domain/ticket-custom-field-filter.js';
import type { TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import type { CustomFieldDefinitionType } from '../../domain/ticket-custom-fields.js';
import type { SortDirection, TicketCursor, TicketSort } from '../ticket-cursor.js';

/**
 * Which tickets an agent may see, as data the store can put in its query (ADR-0017, ADR-0025, ADR-0063). It is the same rule as
 * `TicketAccessPolicy.readerOf` without an escalation, written so that a query can apply it and nobody has to filter afterwards: a ticket is
 * visible when its product is one the agent sees whole (ADR-0063: every product they hold a role in), or one they have any role in and its
 * OWNER team is one of theirs. A role in one product grants nothing in another, and a membership of a team without a role in its product shows nothing.
 */
export interface TicketVisibilityScope {
  /** The products whose every ticket the agent sees: since ADR-0063, every product where they hold a role. */
  readonly wholeProductIds: readonly string[];
  /** The products where the agent has any role. */
  readonly memberProductIds: readonly string[];
  /** The teams the agent belongs to. */
  readonly teamIds: readonly string[];
  /**
   * ADR-0057 §4 with ADR-0055 §6: tickets the agent READS through an escalation to one of their teams, let through in the products of `memberProductIds` only. Only the
   * history of a customer or of a company fills it (`ListTickets`): the inbox and the queues never do.
   */
  readonly readableTicketIds?: readonly string[];
}

/** ADR-0064 §5: what a count by status takes: the scope and the filters of a page, without its order, its position or its size, and without one status (each count is one). */
export type TicketCountCriteria = Omit<TicketListCriteria, 'sort' | 'after' | 'limit' | 'statusId'>;

/** How many tickets one status holds, at most the cap asked for. */
export interface TicketStatusCountRow {
  readonly statusId: string;
  readonly count: number;
}

/**
 * ADR-0082 §5: what `rowsByIds` reads the tickets a search found with: the scope and the filters of a page, without its order, its position or its size (the order is the
 * search's).
 */
export type TicketRowsCriteria = Omit<TicketListCriteria, 'sort' | 'after' | 'limit'>;

/** ADR-0128 §3: what `countGrouped` groups by, as the fields of a ticket row. A discarded ticket's status and category are the ones it had, like in the list. */
export type TicketCountDimension = 'statusCategory' | 'statusId' | 'priority' | 'topicId' | 'productId' | 'assigneeId';

/**
 * ADR-0128 §3: how many tickets one value of a dimension holds, as the query lets them through (not cut at any cap). `key` is the value (`null` for a ticket without a
 * topic or an assignee); `productId` is the product of the tickets for a status or a topic, whose ids belong to a product, and `null` for the other dimensions.
 */
export interface TicketGroupCountRow {
  readonly key: string | null;
  readonly productId: string | null;
  readonly count: number;
}

/** ADR-0128 §4: the date a count is cut into periods by: when the ticket was created, or when it last entered a SOLVED-category status (`solvedAt`, ADR-0107 §15). */
export type TicketCountDate = 'createdAt' | 'solvedAt';

/**
 * ADR-0161 §9: the custom field `customField` orders by, as data: its id, its type and, for a SELECT or a MULTI_SELECT, the values of its options in the order of the field's list
 * (the place of an option in it is its value). The reader knows no names.
 */
export interface CustomFieldSortField {
  readonly fieldId: string;
  readonly type: CustomFieldDefinitionType;
  readonly options: readonly string[];
}

/**
 * ADR-0161 §5, §9: an order by a column of the inbox, resolved by the use case into ids the reader can order by (it never learns a name). The tickets WITHOUT a value come last in
 * BOTH directions, and a tie goes on in the order of `triage` (`priorityRank, slaDueKey, lastMessageAt, _id`, all ascending) whatever the direction.
 * - `priority`: the four priorities in the direction.
 * - `status`, `assignee`: group by group, `groups` being the status ids (or agent ids) in the order asked; a ticket in none of them is not in the answer, and for `assignee` nobody is the last group.
 * - `subject` (text, `es` collation, strength 1), `due` (`slaDueKey`) and `lastMessage` (`lastMessageAt`): by that value in the direction.
 * - `customField`: by the value of one field of the tickets that pass the filters.
 */
export type TicketColumnOrder = DirectedColumnOrder | GroupedColumnOrder | CustomFieldColumnOrder;
export interface DirectedColumnOrder {
  readonly by: 'priority' | 'subject' | 'due' | 'lastMessage';
  readonly direction: SortDirection;
}
export interface GroupedColumnOrder {
  readonly by: 'status' | 'assignee';
  readonly groups: readonly string[];
}
export interface CustomFieldColumnOrder {
  readonly by: 'customField';
  readonly direction: SortDirection;
  readonly field: CustomFieldSortField;
}

/** One agent, or nobody. */
export type AssigneeFilter = { readonly agentId: string } | 'UNASSIGNED';

export interface TicketListCriteria {
  readonly scope: TicketVisibilityScope;
  /**
   * Narrow the tickets the scope lets through; each one only ever takes tickets away. A filter of several values lets through a ticket with ANY of them (OR), and
   * the filters given all apply (AND). An empty list of a filter is none of its values: nothing.
   */
  readonly productId?: string;
  readonly ownerTeamIds?: readonly string[];
  readonly statusCategories?: readonly StatusCategory[];
  /** ADR-0064 §5: one status, a column of the board. Of a discarded ticket it reads the status it had, like the category. */
  readonly statusId?: string;
  /**
   * ADR-0074 §1: any of these statuses (the holders of a sync role, one per product, as the use case resolved them). Of a discarded ticket, the status it had. Empty:
   * none, so nothing.
   */
  readonly statusIds?: readonly string[];
  /** Any of these agents, or nobody (`UNASSIGNED`), mixed at will. */
  readonly assignees?: readonly AssigneeFilter[];
  /** The order: `newest` when it is not given. `triage` is priority, then the nearest due instant of a running SLA clock, then the longest wait (ADR-0058 §4); `due` is that due instant alone (ADR-0074 §1). */
  readonly sort?: TicketSort;
  readonly priorities?: readonly TicketPriority[];
  /** The tickets that came from ANY of these sources (`Ticket.source`). Filters, never orders. Empty: none. */
  readonly sources?: readonly TicketSource[];
  /** The tickets whose topic is one of these (ADR-0042: topics alone, or with their subtopics). Empty: none. */
  readonly topicIds?: readonly string[];
  /** The tickets whose snapshot of the customer has this company (ADR-0032, updated): the history of a company. */
  readonly companyId?: string;
  /** ADR-0091 §4: the tickets that have ANY of these tags of their own. Filters, never orders. Empty: none. */
  readonly tagIds?: readonly string[];
  /** ADR-0091 §4: the tickets whose company has ANY of these tags in the ticket's product (the read field `companyTagIds`, kept from the outbox). Empty: none. */
  readonly companyTagIds?: readonly string[];
  /** ADR-0173 §5: the tickets linked to this bulletin of Shirase, in every product the scope reaches; `null`: the ones linked to none. */
  readonly bulletinId?: string | null;
  /** The tickets of this customer: the history of a customer. */
  readonly contactId?: string;
  /** ADR-0191 §5: leave out the tickets whose data are frozen: finding one by something that is withheld would tell it. */
  readonly withoutFrozen?: true;
  /**
   * ADR-0118 §10, Q9: the tickets whose custom field values match EVERY one of these, each a field of the product asked for (the use case checked the operator against
   * the field's type): an equal value, a MULTI_SELECT holding any of the options, a NUMBER or DATE within a range. Filters, never orders.
   */
  readonly customFields?: readonly CustomFieldFilter[];
  /** ADR-0118 §10: the fields whose values each row carries, by id, for the columns of the inbox; without it a row carries none. Never a filter. */
  readonly customFieldColumns?: readonly string[];
  /** The exact number people use (`IBU-1042`): at most one ticket, if the scope lets it through. */
  readonly number?: string;
  /** ADR-0078 §5: the imported ticket of this help desk whose namespaced key (`zendesk:12345`, `importedExternalId`) is this one: at most one, if the scope lets it through. */
  readonly imported?: { readonly from: ImportSystem; readonly externalId: string };
  /** List the discarded tickets (ADR-0024) instead of the ones in a workflow. The scope and the filters are the same; the status filters read the place the ticket had. */
  readonly discarded?: boolean;
  /**
   * ADR-0058 §4, «Vencidos»: only the tickets breached at this instant (`slaBreachAtOf` at or before it): a running clock past its due instant, or a paused
   * clock that breached.
   */
  readonly breachedAsOf?: Date;
  /**
   * ADR-0074 §1, «SLA at risk»: only the tickets at risk or breached at this instant (`isSlaAtRiskAsOf`): breached as `breachedAsOf` says, or with a running clock
   * whose at-risk notice was handled in its current stretch.
   */
  readonly slaAtRiskAsOf?: Date;
  /** ADR-0159 §6, «En riesgo»: only the tickets at risk at this instant (`slaAtRiskAsOf`) that are not breached (`breachedAsOf`). */
  readonly slaAtRiskOnlyAsOf?: Date;
  /** ADR-0128 §4: created at or after this instant (`createdAt`; an imported ticket's is the one it had at the other help desk). */
  readonly createdFrom?: Date;
  /** ADR-0128 §4: created before this instant (the end is excluded). */
  readonly createdTo?: Date;
  /** ADR-0128 §4: entered a SOLVED-category status for the last time at or after this instant (`solvedAt`, ADR-0107 §15); a ticket not solved has none. */
  readonly solvedFrom?: Date;
  /** ADR-0128 §4: entered a SOLVED-category status for the last time before this instant (the end is excluded). */
  readonly solvedTo?: Date;
  /**
   * Where the previous page ended, in the order of `sort`; the first page has none. `priorityRank` is for `priority` and `triage`; `slaDueKey` (`slaDueKeyOf`)
   * is for `triage` and `due`, which have no place to start without it.
   */
  readonly after?: TicketCursor & { readonly priorityRank?: number; readonly slaDueKey?: Date };
  /**
   * ADR-0161 §9: an order by a column, instead of `sort` (which is then ignored); `columnAfter` is the last row of the previous page, read again within the scope of the agent
   * (the cursor never carries a value), and the page continues after its place in the order.
   */
  readonly columnOrder?: TicketColumnOrder;
  readonly columnAfter?: TicketListRow;
  /** The most rows to answer, in the order of `sort`. */
  readonly limit: number;
}

/**
 * What an agent reads of a ticket in a list: the facts of the ticket and the requester WITHOUT an address (golden rule 7: the list
 * does not need it, and the store does not even read it). A list shows product tickets in a workflow, or (when it is asked for) the discarded
 * ones (ADR-0024) with the place they had; one in triage has no product and is never listed.
 */
export interface TicketListRow extends Partial<ImportedSource> {
  readonly id: string;
  readonly number: string;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly assigneeId: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly priority: TicketPriority;
  readonly topicId: string | null;
  readonly source: TicketSource;
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null };
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly messageCount: number;
  /** What the ticket is about (ADR-0039), or `null`. Personal data: only an agent's list carries it. */
  readonly subject: string | null;
  /** The first characters of the first customer message (ADR-0039). */
  readonly excerpt: string;
  /** Why and when the ticket was discarded (ADR-0024); `null` for a ticket in a workflow. Of a discarded ticket `statusId` and `statusCategory` are the ones it had. */
  readonly discard: { readonly reason: DiscardReason; readonly discardedAt: Date } | null;
  /** The customer SLA clocks as stored (ADR-0058), `null` without them: the use case reads their standing at the instant of the request, never the store. */
  readonly sla: TicketSlaSnapshot | null;
  /** ADR-0064 §5: the version of the workflow the ticket is in, whose edges say where it can move; `null` for a discarded ticket, which is in none. */
  readonly workflowVersion: number | null;
  /** ADR-0091 §4: the ticket's own tags, by id, in the order they were added. Internal: only an agent's list carries them. */
  readonly tagIds: readonly string[];
  /** ADR-0091 §4: the tags of the ticket's company in its product, by id, apart from the ticket's own (the read field, which follows the company a moment late). */
  readonly companyTagIds: readonly string[];
  /** ADR-0118 §10: the ticket's values of the fields asked as columns (`customFieldColumns`), in the ticket's order; absent when no column was asked. */
  readonly customFields?: readonly TicketCustomFieldValue[];
  /** ADR-0191 §4: when the data of its person was erased: what is left are its figures. Absent for any other ticket. */
  readonly erasedAt?: Date;
  /** ADR-0191 §5: since when its data are frozen. The row still has them: who is shown them is for the use case to say (`shownRow`). */
  readonly frozenAt?: Date;
}

/**
 * Which tickets a customer lists (ADR-0035 section 6): their own, in the product of their token. Both come from the actor and are part of the QUERY: a company
 * scope does not widen it, a cursor of one's own cannot, and no filter of an agent applies (the status of a ticket is not the customer's to see: conflict C14).
 */
interface ContactTicketListPage {
  readonly contactId: string;
  readonly after?: TicketCursor;
  readonly limit: number;
}

/**
 * Whose tickets a customer lists: the contact's in the product of their token, or (ADR-0116 §9) for a customer of a group's widget the contact's in every product
 * that is a member of the group now (`memberProductIds`, read by the use case) plus the ones that entered through the group (`groupId`).
 */
export type ContactTicketListCriteria = ContactTicketListPage & ({ readonly productId: string } | { readonly groupId: string; readonly memberProductIds: readonly string[] });

/** Where a ticket came from, by the id of the ticket only: the customer needs to know which conversation it continues, not which message of it was split. */
export interface CustomerTicketOrigin {
  /** ADR-0115 §4: never the link of a triage ticket to the ticket of an inactive product it answered, which is the agents' alone. */
  readonly kind: Exclude<TicketOriginKind, 'INACTIVE_PRODUCT_REPLY'>;
  readonly ticketId: string;
}

/**
 * What a customer reads of a ticket in their list: ADR-0034 section 6 without the messages. The customer's view of a ticket has an id, a number and the
 * instant it was opened; and no status, assignee, team, counter or time of the last activity (each would tell them how many internal notes there are, or when
 * one was added). The origin is the one addition (ADR-0035): which ticket this one continues or was split from.
 */
export interface CustomerTicketRow {
  readonly id: string;
  readonly number: string;
  readonly createdAt: Date;
  readonly origin: CustomerTicketOrigin | null;
  /** The customer's own words (ADR-0043, `customerSubjectOf`): the original subject, else the excerpt of their first message. Never the help desk's rewrite. */
  readonly subject: string;
  /** The category of the ticket's status (ADR-0043): never the status's id or name, which are internal. */
  readonly statusCategory: StatusCategory;
  /** When the ticket last entered a SOLVED-category status (ADR-0107 §15), present only while it is SOLVED. */
  readonly solvedAt?: Date;
  /** ADR-0116 §8: the label of the alias the customer chose when the ticket entered through a group, as the ticket stored it; absent for every other ticket. */
  readonly aliasLabel?: string;
}

/**
 * A customer's row as the store reads it: the row, with the origin as stored (the use case drops the one the customer is not told, ADR-0115 §4), and the id of the
 * ticket's status, which the use case needs for the label rule (ADR-0053 §7) and never hands over.
 */
export interface CustomerTicketListRow extends Omit<CustomerTicketRow, 'origin' | 'aliasLabel'> {
  readonly origin: { readonly kind: TicketOriginKind; readonly ticketId: string } | null;
  readonly statusId: string;
  /** The ticket's product, for the escalation statuses of that product (ADR-0053 §7); never handed over (a group's customer is never told it, ADR-0116 §9). */
  readonly productId: string;
  readonly aliasLabel: string | null;
}

/**
 * Which tickets are the OTHER open tickets of a customer (ADR-0041): the contact's, in one product, in a status category other than SOLVED and CLOSED, not discarded, not the ticket
 * the admin acts from, and inside the visibility scope of the actor (the scope is part of the query, as for the list).
 */
export interface OpenTicketsOfContactCriteria {
  readonly scope: TicketVisibilityScope;
  readonly contactId: string;
  readonly productId: string;
  readonly excludeTicketId: string;
}

/**
 * The read side of the ticket list. The scope is part of the query, never a filter on the rows it returns: what the agent may not see
 * is never read. The order is `(createdAt, id)` newest first, which no write changes, so a page is the same page whatever happens to
 * the tickets meanwhile. It answers at most `limit` rows, as many as there are when fewer.
 */
export interface TicketListReader {
  page(criteria: TicketListCriteria): Promise<readonly TicketListRow[]>;
  /**
   * ADR-0082 §5: the rows of the tickets a search found, as `page` reads them (the same scope and filters in the query, the same projection), in the order of `ids`,
   * each once. An id the scope or the filters do not let through, that names no ticket of the tenant, or that is not an id answers no row: a ticket that changed
   * between the search and this read is simply not shown.
   */
  rowsByIds(criteria: TicketRowsCriteria, ids: readonly string[]): Promise<readonly TicketListRow[]>;
  /**
   * ADR-0064 §5: how many tickets of each status the page's query would let through (the same scope and filters, as `page` with that `statusId`), in the order of
   * `statusIds`, each stopping at `cap`. A status that is not an id counts nothing; so does a filter that is not one.
   */
  countByStatus(criteria: TicketCountCriteria, statusIds: readonly string[], cap: number): Promise<readonly TicketStatusCountRow[]>;
  /**
   * ADR-0161 §9: the agents that hold any ticket of the organization, by id, in no order (a distinct over an index: cheap), so that an order by assignee asks for the names of
   * those and not of every agent. It says only who holds tickets; which tickets a page shows is decided by its query, with the scope.
   */
  assigneeIdsInUse(): Promise<readonly string[]>;
  /**
   * ADR-0128 §3: how many tickets of each value of `dimension` the query would let through (the same scope and filters as `page`, with no position and no size),
   * every value that has any, in no order, each count exact (the use case applies the cap). Zero-count values are not rows. A filter that is not an id counts nothing.
   */
  countGrouped(criteria: TicketCountCriteria, dimension: TicketCountDimension): Promise<readonly TicketGroupCountRow[]>;
  /**
   * ADR-0128 §4: how many tickets of the query fall in each period of `boundaries` (instants in ascending order): period `i` is `[boundaries[i], boundaries[i + 1])`,
   * so the answer has `boundaries.length - 1` counts, zero for a period with none, in order. A ticket outside every period, or without that date, is in none.
   */
  countByBuckets(criteria: TicketCountCriteria, field: TicketCountDate, boundaries: readonly Date[]): Promise<readonly number[]>;
  /**
   * The same pages for the customer: their own tickets in the product of their token, in a workflow (a discarded ticket is in no list, ADR-0024, and one in
   * triage has no product), newest first, as `CustomerTicketRow`s. The contact and the product are the query's, so the tickets of another customer, or of the
   * same customer in another product, are never read. For a group's customer (ADR-0116 §9), the member products and the group are the query's instead. An id
   * that is not an id answers nothing.
   */
  pageOfContact(criteria: ContactTicketListCriteria): Promise<readonly CustomerTicketListRow[]>;
  /** How many open tickets the contact has in the product besides the one named (ADR-0041), among the ones the scope lets through. A value that is not an id counts nothing. */
  countOpenOfContact(criteria: OpenTicketsOfContactCriteria): Promise<number>;
  /** Their ids in ascending order, at most `limit`, after `afterId` when it is given: a stable walk that a write to those tickets does not move (the order is by id alone). */
  openIdsOfContact(criteria: OpenTicketsOfContactCriteria & { readonly afterId?: string; readonly limit: number }): Promise<readonly string[]>;
}
