import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { ContactTicketListCriteria, CustomerTicketListRow, OpenTicketsOfContactCriteria, TicketCountCriteria, TicketCountDate, TicketCountDimension, TicketGroupCountRow, TicketListCriteria, TicketListReader, TicketListRow, TicketRowsCriteria, TicketStatusCountRow, TicketVisibilityScope } from '../../application/ports/ticket-list.reader.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import { customerSubjectOf, importedSourceOf } from '../../domain/ticket.js';
import { isImportSystem, PRIORITY_RANK } from '../../domain/ticket-vocabulary.js';
import type { DiscardReason, TicketOriginKind, TicketPriority, TicketSource } from '../../domain/ticket-vocabulary.js';
import type { TicketSort } from '../../application/ticket-cursor.js';
import type { CustomFieldFilter } from '../../domain/ticket-custom-field-filter.js';
import { customFieldsOf, slaOf } from './mongo-ticket.repository.js';
import { assigneeIdsInUse, pageByColumn } from './mongo-ticket-column-order.js';
import type { TicketDoc } from './ticket.schema.js';

/** The order of the list: newest first, the id breaking a tie of instants. Both never change, so a page is the same page whatever happens to the tickets. */
export const TICKET_LIST_SORT = { createdAt: -1, _id: -1 } as const;

/**
 * The order of each sort of the agents' list (A5). `newest` is `TICKET_LIST_SORT`; `oldest` is exactly its reverse, so the same indexes serve it read backwards; `priority` leads with
 * the rank (URGENT 0 to LOW 3) and then the newest first, which has indexes of its own (`ticket.schema.ts`). All end in `_id`, which makes each order total and each keyset exact.
 */
export const TICKET_LIST_SORTS = {
  newest: TICKET_LIST_SORT,
  oldest: { createdAt: 1, _id: 1 },
  priority: { priorityRank: 1, createdAt: -1, _id: -1 },
  triage: { priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 },
  due: { slaDueKey: 1, _id: 1 },
} as const;

/** What the store reads of a ticket for a list: everything but the address of the requester (golden rule 7: the list does not need it, so it is not even read). */
export const TICKET_LIST_PROJECTION = { 'contact.pii.email': 0 } as const;

export type Clause = Record<string, unknown>;

/** The scope as a clause of the query (`TicketAccessPolicy.readerOf` for an agent, ADR-0063), or `undefined` when it lets nothing through. */
export function visibleBy(scope: TicketVisibilityScope): Clause | undefined {
  const visible: Clause[] = [];
  if (scope.wholeProductIds.length > 0) visible.push({ productId: { $in: scope.wholeProductIds.map(toBinary) } });
  if (scope.memberProductIds.length > 0 && scope.teamIds.length > 0) visible.push({ productId: { $in: scope.memberProductIds.map(toBinary) }, ownerTeamId: { $in: scope.teamIds.map(toBinary) } });
  // ADR-0055 §6 (a history only, ADR-0057 §4): the tickets read through an escalation, in the products where the agent has a role. What is not an id names nothing.
  const readable = (scope.readableTicketIds ?? []).map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);
  if (readable.length > 0 && scope.memberProductIds.length > 0) visible.push({ _id: { $in: readable.map(toBinary) }, productId: { $in: scope.memberProductIds.map(toBinary) } });
  if (visible.length === 0) return undefined;
  return visible.length === 1 ? visible[0] : { $or: visible };
}

/**
 * The query of a page, or `undefined` when nothing can match (an empty scope, or a filter that is not an id, which the BSON conversion would throw on).
 *
 * The scope is part of it, never a filter on the rows it returns: a ticket is visible when its product is one the agent supervises (every team of
 * it) or one they have a role in and its OWNER team is one of theirs (the rule of `TicketAccessPolicy.viewerOf`; the contract of the reader runs it
 * against the policy). Only product tickets in a workflow are listed: a discarded one has no category and is counted apart (ADR-0024), and one in
 * triage has no product. A document that says `PRODUCT` and lacks what a row is made of (a product, an owner team, a status and its category: storage
 * we did not write) is not selected, so that it cannot fail the page of the others and the page still has `limit` rows when there are that many.
 * The filters only add conditions, so they can only take tickets away. The keyset is `(createdAt, _id)` descending: the tickets that come after the
 * cursor in the order of the list. A cursor whose id is not an id answers nothing, like a filter that is not one: the use case only hands over a cursor
 * it decoded, and the reader does not depend on that.
 */
/** ADR-0128 §4: `[from, to)` as a condition on a date, `undefined` without either end. */
const rangeOf = (from: Date | undefined, to: Date | undefined): { $gte?: Date; $lt?: Date } | undefined =>
  from === undefined && to === undefined ? undefined : { ...(from === undefined ? {} : { $gte: from }), ...(to === undefined ? {} : { $lt: to }) };

export function ticketListFilter(criteria: Omit<TicketListCriteria, 'limit'> & { readonly limit?: number }): Clause | undefined {
  const visibleClause = visibleBy(criteria.scope);
  if (visibleClause === undefined) return undefined;

  // What `rowOf` needs of a document: a ticket in a workflow has its owner team and its status; a discarded one has its owner team and the place it had (ADR-0024).
  const wanted: Clause = criteria.discarded === true
    ? { state: 'DISCARDED', ownerTeamId: { $type: 'binData' }, 'discard.previous.statusId': { $type: 'binData' }, 'discard.previous.statusCategory': { $type: 'string' } }
    : { state: 'PRODUCT', ownerTeamId: { $type: 'binData' }, statusId: { $type: 'binData' }, statusCategory: { $type: 'string' } };
  const clauses: Clause[] = [wanted, visibleClause]; // the scope asks for the product
  const productId = criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId);
  if (criteria.productId !== undefined && productId === undefined) return undefined;
  if (productId !== undefined) clauses.push({ productId: toBinary(productId) });
  // A filter of several values is any of them: one value is an equality, several an `$in`, which the same indexes answer (a point lookup per value). An empty list is none
  // of them: nothing. Any value that is not an id makes the whole page nothing (the BSON conversion would throw on it).
  const ownerTeamIds = criteria.ownerTeamIds === undefined ? undefined : binariesOf(criteria.ownerTeamIds);
  if (ownerTeamIds === null) return undefined;
  if (ownerTeamIds !== undefined) clauses.push({ ownerTeamId: anyOf(ownerTeamIds) });
  if (criteria.statusCategories !== undefined) clauses.push({ [criteria.discarded === true ? 'discard.previous.statusCategory' : 'statusCategory']: anyOf(criteria.statusCategories) });
  if (criteria.statusId !== undefined) {
    // ADR-0064 §5: a column of the board. A value that is not an id makes the whole filter match nothing (the BSON conversion would throw on it).
    const statusId = canonicalUuid(criteria.statusId);
    if (statusId === undefined) return undefined;
    clauses.push(criteria.discarded === true ? { 'discard.previous.statusId': toBinary(statusId) } : { statusId: toBinary(statusId) });
  }
  if (criteria.statusIds !== undefined) {
    // ADR-0074 §1: the holders of a sync role, one per product. A value that is not an id makes the whole filter match nothing; none matches nothing.
    const statusIds = binariesOf(criteria.statusIds);
    if (statusIds === null) return undefined;
    clauses.push({ [criteria.discarded === true ? 'discard.previous.statusId' : 'statusId']: anyOf(statusIds) });
  }
  if (criteria.withoutFrozen === true) clauses.push({ frozenAt: null }); // ADR-0191 §5: a residual filter; no ticket of before has the field
  if (criteria.number !== undefined) clauses.push({ number: criteria.number });
  // ADR-0078 §5: an imported ticket by its namespaced key. The source (always EMAIL for an import, ADR-0078 §2) and `$type` repeat the partial unique index on
  // `externalId` (tenant, product, source, key), so each product of the scope is a point read; `importedFrom` keeps out a product's own key that only looks like one.
  if (criteria.imported !== undefined) clauses.push({ source: 'EMAIL', externalId: { $eq: criteria.imported.externalId, $type: 'string' }, importedFrom: criteria.imported.from });
  // The rank is what the priority indexes hold: asking for it keeps them usable; the priority itself states what the rank means.
  if (criteria.priorities !== undefined) clauses.push({ priorityRank: anyOf(criteria.priorities.map((priority) => PRIORITY_RANK[priority])), priority: anyOf(criteria.priorities) });
  // Where the tickets came from: a residual filter of three values, within what the indexes of the scope and the other filters already narrowed (no index of its own).
  if (criteria.sources !== undefined) clauses.push({ source: anyOf(criteria.sources) });
  if (criteria.topicIds !== undefined) {
    // ADR-0042: topics alone, or with their subtopics.
    const topicIds = binariesOf(criteria.topicIds);
    if (topicIds === null) return undefined;
    clauses.push({ topicId: anyOf(topicIds) });
  }
  if (criteria.companyId !== undefined) {
    const companyId = canonicalUuid(criteria.companyId);
    if (companyId === undefined) return undefined;
    clauses.push({ 'contact.companyId': toBinary(companyId) });
  }
  // ADR-0091 §4: a tag of the ticket, a tag of its company (the read field). Each is an array: an equality or an `$in` matches a ticket that holds any of the values,
  // which the multikey indexes `tenantId + tagIds` and `tenantId + companyTagIds` answer. They filter; the order stays the sort's.
  for (const field of ['tagIds', 'companyTagIds'] as const) {
    const asked = criteria[field];
    if (asked === undefined) continue;
    const tagIds = binariesOf(asked);
    if (tagIds === null) return undefined;
    clauses.push({ [field]: anyOf(tagIds) });
  }
  if (criteria.bulletinId === null) clauses.push({ bulletinId: null });
  else if (criteria.bulletinId !== undefined) {
    // ADR-0173 §5: `$type` repeats the filter of the partial index that has only the linked tickets; without it the planner cannot tell that the index has them all.
    const bulletinId = canonicalUuid(criteria.bulletinId);
    if (bulletinId === undefined) return undefined;
    clauses.push({ bulletinId: { $eq: toBinary(bulletinId), $type: 'binData' } });
  }
  if (criteria.contactId !== undefined) {
    const contactId = canonicalUuid(criteria.contactId);
    if (contactId === undefined) return undefined;
    clauses.push({ contactId: toBinary(contactId) });
  }
  if (criteria.customFields !== undefined) {
    // ADR-0118 §10, §14: one `$elemMatch` per field, so the field and its value are of the SAME element (the multikey index `tenantId + customFields.fieldId +
    // customFields.value` bounds both). A MULTI_SELECT's value is a list, which `$in` matches when it holds any of the options; a range compares only values of the
    // bound's own BSON type (a number with numbers, a `YYYY-MM-DD` text with texts). They filter; the order stays the sort's.
    for (const filter of criteria.customFields) {
      const fieldId = canonicalUuid(filter.fieldId);
      if (fieldId === undefined) return undefined;
      clauses.push({ customFields: { $elemMatch: { fieldId: toBinary(fieldId), value: customFieldValueCondition(filter) } } });
    }
  }
  // ADR-0058 §4, «Vencidos»: breached by now. The partial indexes on `slaBreachAt` hold only dates, and `$lte` a date never matches `null`.
  if (criteria.breachedAsOf !== undefined) clauses.push(breachedBy(criteria.breachedAsOf));
  // ADR-0074 §1, «SLA at risk» (`isSlaAtRiskAsOf`): breached by now, or a running clock whose at-risk notice was handled in its stretch, while the SLA is on.
  if (criteria.slaAtRiskAsOf !== undefined) clauses.push({ $or: [breachedBy(criteria.slaAtRiskAsOf), ...atRiskClocks] });
  // ADR-0159 §6: at risk and not breached by now; `$nor` keeps the tickets without a breach instant.
  if (criteria.slaAtRiskOnlyAsOf !== undefined) clauses.push({ $or: atRiskClocks }, { $nor: [breachedBy(criteria.slaAtRiskOnlyAsOf)] });
  // ADR-0128 §4: half-open ranges. `solvedAt` is `null` while a ticket is not solved, and a range on a date never matches `null`.
  const createdAt = rangeOf(criteria.createdFrom, criteria.createdTo);
  if (createdAt !== undefined) clauses.push({ createdAt });
  const solvedAt = rangeOf(criteria.solvedFrom, criteria.solvedTo);
  if (solvedAt !== undefined) clauses.push({ solvedAt: { $type: 'date', ...solvedAt } });
  if (criteria.assignees !== undefined) {
    // Agents and nobody, mixed: `null` is one more value of the `$in`, which matches a ticket without an assignee as `assigneeId: null` does.
    const agents = binariesOf(criteria.assignees.flatMap((assignee) => (assignee === 'UNASSIGNED' ? [] : [assignee.agentId])));
    if (agents === null) return undefined;
    clauses.push({ assigneeId: anyOf([...(criteria.assignees.includes('UNASSIGNED') ? [null] : []), ...agents]) });
  }
  if (criteria.after !== undefined) {
    const keyset = keysetAfter(criteria.sort ?? 'newest', criteria.after);
    if (keyset === undefined) return undefined;
    clauses.push(keyset);
  }
  return { $and: clauses };
}

/** What the value of the field must be for one custom field filter. */
function customFieldValueCondition(filter: CustomFieldFilter): unknown {
  if (filter.match === 'EQUALS') return filter.value;
  if (filter.match === 'ANY_OF') return { $in: filter.values };
  return { ...(filter.gte === undefined ? {} : { $gte: filter.gte }), ...(filter.lte === undefined ? {} : { $lte: filter.lte }) };
}

/**
 * A clock of the ticket that runs, unmet, with its at-risk notice handled (`SlaNoticeKey`), on a ticket whose SLA is not suspended (a ticket of before it has no
 * flag). ADR-0135 §4: a first response the ticket does not have (`null` never has a state) or has suspended on its own is not looked at.
 */
const atRiskClock = (field: 'firstResponse' | 'resolution', name: 'FIRST_RESPONSE' | 'RESOLUTION'): Clause => ({
  [`sla.${field}.state`]: 'RUNNING',
  [`sla.${field}.metAt`]: null,
  'sla.noticesSent': `${name}.AT_RISK`,
  'sla.suspended': { $ne: true },
  ...(field === 'firstResponse' ? { 'sla.firstResponseSuspended': { $ne: true } } : {}),
});

const atRiskClocks: Clause[] = [atRiskClock('firstResponse', 'FIRST_RESPONSE'), atRiskClock('resolution', 'RESOLUTION')];

/** ADR-0058 §4, «Vencidos»: breached at or before this instant. */
const breachedBy = (at: Date): Clause => ({ slaBreachAt: { $type: 'date', $lte: at } });

/** One value is an equality and several an `$in`; none is an `$in` of nothing, which matches nothing. */
const anyOf = <T>(values: readonly T[]): T | { $in: readonly T[] } => (values.length === 1 ? (values[0] as T) : { $in: values });

/** The ids as binaries, or `null` when one of them is not an id (the BSON conversion would throw on it). */
function binariesOf(ids: readonly string[]): ReturnType<typeof toBinary>[] | null {
  const canonical = ids.map((id) => canonicalUuid(id));
  return canonical.every((id): id is string => id !== undefined) ? canonical.map((id) => toBinary(id)) : null;
}

/**
 * ADR-0064 §5: the query of the count of one status: the query of a page of that status (the same scope and filters), with no position. `undefined` when nothing can match.
 */
export function ticketCountFilter(criteria: TicketCountCriteria, statusId: string): Clause | undefined {
  return ticketListFilter({ ...criteria, statusId });
}

/**
 * The tickets that come AFTER the cursor in the order of the sort. `newest` is `(createdAt, _id)` descending, `oldest` the same ascending, and `priority` is `(priorityRank)` ascending then
 * the newest first: the tickets of a worse (higher) rank, or of the same rank and older. `triage` is `(priorityRank, slaDueKey, lastMessageAt, _id)` all ascending, and its cursor's instant
 * is the last activity: the tickets of a higher rank, or of the same rank and a later due key, or the same due key and a later last activity (they waited less), or the same instant
 * and a greater id. `undefined` for a cursor whose id is not an id, like a filter that is not one.
 */
export function keysetAfter(sort: TicketSort, after: NonNullable<TicketListCriteria['after']>): Clause | undefined {
  const { createdAt } = after;
  const id = canonicalUuid(after.id);
  if (id === undefined) return undefined;
  const older: Clause = { $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: toBinary(id) } }] };
  if (sort === 'newest') return older;
  if (sort === 'oldest') return { $or: [{ createdAt: { $gt: createdAt } }, { createdAt, _id: { $gt: toBinary(id) } }] };
  if (sort === 'due') {
    // ADR-0074 §1: `(slaDueKey, _id)` ascending: a later due key, or the same one and a greater id.
    const due = after.slaDueKey;
    if (due === undefined) return undefined; // the due key is the order: without it there is no place to start
    return { $or: [{ slaDueKey: { $gt: due } }, { slaDueKey: due, _id: { $gt: toBinary(id) } }] };
  }
  const rank = after.priorityRank;
  if (rank === undefined) return undefined; // a cursor of this sort always has one: without it there is no place to start
  if (sort === 'triage') {
    const due = after.slaDueKey;
    if (due === undefined) return undefined; // the due key is part of the order: without it there is no place to start
    const waitedLess: Clause = { $or: [{ lastMessageAt: { $gt: createdAt } }, { lastMessageAt: createdAt, _id: { $gt: toBinary(id) } }] };
    return { $or: [{ priorityRank: { $gt: rank } }, { priorityRank: rank, slaDueKey: { $gt: due } }, { priorityRank: rank, slaDueKey: due, ...waitedLess }] };
  }
  return { $or: [{ priorityRank: { $gt: rank } }, { priorityRank: rank, ...older }] }; // `older` is an $or: spread keeps its key next to the rank
}

/**
 * The projection of a page: without the requester's address, and without the custom field values unless a column asks for them (ADR-0118 §10: then the row keeps
 * only the values of those fields).
 */
export const projectionOf = (criteria: { readonly customFieldColumns?: readonly string[] }) => (criteria.customFieldColumns === undefined ? { ...TICKET_LIST_PROJECTION, customFields: 0 } : TICKET_LIST_PROJECTION);

/** The values of the fields asked as columns, in the ticket's order; `undefined` when no column was asked. */
const columnValuesOf = (doc: TicketDoc, columns: readonly string[] | undefined) => {
  if (columns === undefined) return undefined;
  const wanted = new Set(columns.flatMap((id) => canonicalUuid(id) ?? []));
  return customFieldsOf(doc).filter((value) => wanted.has(value.fieldId));
};

export const rowOf = (doc: TicketDoc, columns?: readonly string[]): TicketListRow => {
  if (doc.productId === null || doc.ownerTeamId === null) throw new Error(`The ticket ${fromBinary(doc._id)} is listed but has no product or owner team`); // the query only asks for them
  // A ticket in a workflow is in its status; a discarded one is listed with the place it had (ADR-0024). The query only selects documents that have one or the other.
  const discard = doc.state === 'DISCARDED' ? doc.discard : null;
  const place = discard === null ? (doc.statusId !== null && doc.statusCategory !== null ? { statusId: doc.statusId, statusCategory: doc.statusCategory } : undefined) : discard.previous;
  // A ticket discarded from triage has no place (`previous` null) and no product: no scope reaches it and the query asks for a stored place, so it is never read here.
  if (place === undefined || place === null) throw new Error(`The ticket ${fromBinary(doc._id)} is listed but has no place in a workflow (in one, or the one it was discarded from)`);
  return {
    id: fromBinary(doc._id),
    number: doc.number,
    productId: fromBinary(doc.productId),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    assigneeId: doc.assigneeId === null ? null : fromBinary(doc.assigneeId),
    statusId: fromBinary(place.statusId),
    statusCategory: place.statusCategory as StatusCategory,
    priority: doc.priority as TicketPriority,
    topicId: doc.topicId === null ? null : fromBinary(doc.topicId),
    source: doc.source as TicketSource,
    ...(typeof doc.importedFrom === 'string' && isImportSystem(doc.importedFrom) ? importedSourceOf(doc.importedFrom, doc.externalId) : undefined),
    contact: { contactId: fromBinary(doc.contactId), displayName: doc.contact.pii.displayName, companyId: doc.contact.companyId === null ? null : fromBinary(doc.contact.companyId) },
    createdAt: doc.createdAt,
    lastMessageAt: doc.lastMessageAt,
    messageCount: doc.messageCount,
    subject: doc.pii?.subject ?? null, // a ticket of before ADR-0039 has no `pii`
    excerpt: doc.pii?.excerpt ?? '',
    discard: discard === null ? null : { reason: discard.reason as DiscardReason, discardedAt: discard.discardedAt },
    sla: slaOf(doc),
    // ADR-0064 §5: only a ticket in a workflow has a version; a discarded one is in none (a discard record is enough to say so, whatever the state field holds), and a
    // document written before the field lacks it.
    workflowVersion: doc.state === 'PRODUCT' && (doc.discard ?? null) === null ? (doc.workflowVersion ?? null) : null,
    // ADR-0091 §4: the ticket's own tags and, apart, its company's (the read field); a ticket stored before them has neither.
    tagIds: (doc.tagIds ?? []).map(fromBinary),
    companyTagIds: (doc.companyTagIds ?? []).map(fromBinary),
    ...(columns === undefined ? {} : { customFields: columnValuesOf(doc, columns) ?? [] }),
    ...(doc.erasedAt instanceof Date ? { erasedAt: doc.erasedAt } : {}), // ADR-0191 §4
    ...(doc.frozenAt instanceof Date ? { frozenAt: doc.frozenAt } : {}), // ADR-0191 §5
  };
};

/**
 * What the store reads of a ticket for the customer's list (ADR-0035 section 6, ADR-0043): the id, the number, the instant, the origin, the CATEGORY of its status, and the
 * customer's own words (`pii.originalSubject`, else `pii.excerpt`). Never the working subject (`pii.subject`, the help desk's), the status id or name, the contact snapshot,
 * the counters or the rest.
 */
export const CUSTOMER_TICKET_LIST_PROJECTION = { number: 1, createdAt: 1, origin: 1, statusCategory: 1, statusId: 1, productId: 1, aliasLabel: 1, solvedAt: 1, 'pii.originalSubject': 1, 'pii.excerpt': 1 } as const;

/**
 * The query of a page of a customer's tickets (ADR-0035 section 6), or `undefined` when nothing can match (a contact, a product or a cursor that is not an id,
 * which the BSON conversion would throw on). The contact AND the product are the query's, never a filter on its rows: a ticket is the customer's when it is theirs
 * and in the product of their token, which is `TicketAccessPolicy.viewerOf` for a contact (a contract test checks it against the policy). Only product tickets
 * in a workflow are listed: a discarded one is in no list (ADR-0024) and one in triage has no product. The keyset is `(createdAt, _id)` descending.
 */
export function contactTicketListFilter(criteria: ContactTicketListCriteria): Clause | undefined {
  const contactId = canonicalUuid(criteria.contactId);
  const reach = reachOf(criteria);
  if (contactId === undefined || reach === undefined) return undefined;
  // In a workflow, with the category and the id of a status: a discarded ticket is in no list (ADR-0024), every row says its category (ADR-0043), and a
  // document bent by hand without its status is left out rather than failing the whole page. An internal request is in no view of the customer (ADR-0110 §2): a
  // residual clause on the contact's own tickets, which the contact index already narrowed.
  const clauses: Clause[] = [{ contactId: toBinary(contactId), ...reach, state: 'PRODUCT', statusCategory: { $type: 'string' }, statusId: { $type: 'binData' }, source: { $ne: 'INTERNAL' } }];
  if (criteria.after !== undefined) {
    const { createdAt } = criteria.after;
    const id = canonicalUuid(criteria.after.id);
    if (id === undefined) return undefined;
    clauses.push({ $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: toBinary(id) } }] });
  }
  return { $and: clauses };
}

/**
 * Which of the contact's tickets the customer reaches: the product of their token; or, for a group's customer (ADR-0116 §9), the products that are members of the
 * group now and the tickets that entered through the group (`{ tenantId, contactId, createdAt, _id }` reads the contact's tickets in order for it). `undefined`
 * for a product or a group that is not an id; a member that is not one is left out.
 */
function reachOf(criteria: ContactTicketListCriteria): Clause | undefined {
  if (!('groupId' in criteria)) {
    const productId = canonicalUuid(criteria.productId);
    return productId === undefined ? undefined : { productId: toBinary(productId) };
  }
  const groupId = canonicalUuid(criteria.groupId);
  if (groupId === undefined) return undefined;
  const members = criteria.memberProductIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined);
  return { $or: [{ groupId: toBinary(groupId) }, ...(members.length === 0 ? [] : [{ productId: { $in: members.map(toBinary) } }])] };
}

const customerRowOf = (doc: TicketDoc): CustomerTicketListRow => ({
  id: fromBinary(doc._id),
  number: doc.number,
  createdAt: doc.createdAt,
  // A ticket stored before ADR-0035 has no `origin` field: that is no origin.
  origin: doc.origin === undefined || doc.origin === null ? null : { kind: doc.origin.kind as TicketOriginKind, ticketId: fromBinary(doc.origin.ticketId) },
  // ADR-0043: the customer's own words, never `pii.subject` (the help desk's, not even read); a ticket of before ADR-0039 has no `pii` and says nothing.
  subject: customerSubjectOf({ originalSubject: doc.pii?.originalSubject ?? null, excerpt: doc.pii?.excerpt ?? '' }),
  statusCategory: doc.statusCategory as StatusCategory, // the filter keeps tickets in a workflow, which always have one
  statusId: fromBinary(doc.statusId as NonNullable<TicketDoc['statusId']>), // the filter keeps tickets with one; for the label rule (ADR-0053 §7), never handed to the customer
  productId: fromBinary(doc.productId as NonNullable<TicketDoc['productId']>), // a ticket in a workflow is a product's; for the same rule, never handed over
  aliasLabel: doc.aliasLabel ?? null, // ADR-0116 §8: absent on a ticket stored before it
  // ADR-0107 §15: null or absent (stored before it) while the ticket is not SOLVED.
  ...(doc.solvedAt instanceof Date ? { solvedAt: doc.solvedAt } : {}),
});

/**
 * The query of the OTHER open tickets of a contact in a product (ADR-0041), or `undefined` when nothing can match (an id that is not one, an empty scope). Open is a ticket in a workflow
 * (`state: PRODUCT`) whose category is neither SOLVED nor CLOSED: a discarded ticket has no category of its own here and one in triage has no product. The scope is part of the query.
 * The contact and the product lead the filter, so the index `contactId, productId, createdAt, _id` serves it.
 */
export function openTicketsOfContactFilter(criteria: OpenTicketsOfContactCriteria): Clause | undefined {
  const [contactId, productId, excluded] = [canonicalUuid(criteria.contactId), canonicalUuid(criteria.productId), canonicalUuid(criteria.excludeTicketId)];
  const visible = visibleBy(criteria.scope);
  if (contactId === undefined || productId === undefined || excluded === undefined || visible === undefined) return undefined;
  return {
    $and: [
      { contactId: toBinary(contactId), productId: toBinary(productId), state: 'PRODUCT', statusCategory: { $nin: ['SOLVED', 'CLOSED'] }, _id: { $ne: toBinary(excluded) }, ownerTeamId: { $type: 'binData' } },
      visible,
    ],
  };
}

/** ADR-0128 §3: the fields a count by one dimension reads; a discarded ticket's status and category are in the place it had (`discard.previous`), like in the list. */
function dimensionProjection(dimension: TicketCountDimension, discarded: boolean): Record<string, 1> {
  const field = discarded && (dimension === 'statusId' || dimension === 'statusCategory') ? `discard.previous.${dimension}` : dimension;
  return { productId: 1, [field]: 1 };
}

/** The value of the dimension in a document read with `dimensionProjection`, as the id or the word the row carries; `null` for a ticket without one. */
function dimensionKeyOf(doc: TicketDoc, dimension: TicketCountDimension, discarded: boolean): string | null {
  const place = discarded ? doc.discard?.previous : doc;
  const value = dimension === 'statusId' || dimension === 'statusCategory' ? place?.[dimension] : doc[dimension];
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : fromBinary(value);
}

/** The index of the period `[edges[i], edges[i + 1])` that holds the instant, `-1` before the first edge or from the last one on. */
function periodIndexOf(edges: readonly number[], at: number): number {
  let low = 0;
  let high = edges.length - 1; // the last edge starts no period
  if (high < 1 || at < (edges[0] as number) || at >= (edges[high] as number)) return -1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (at >= (edges[middle] as number)) low = middle;
    else high = middle;
  }
  return low;
}

/** Every query is the tenant's: the TenantScopedCollection adds the tenant of the context to each filter (ADR-0030), and every list index starts with it. */
export class MongoTicketListReader implements TicketListReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async pageOfContact(criteria: ContactTicketListCriteria): Promise<readonly CustomerTicketListRow[]> {
    const filter = contactTicketListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, like `page`: Mongoose cannot compare a BSON UUID with `$lt`, and the keyset needs it on `_id`.
    const docs = await this.tickets.driver.find(filter, { projection: CUSTOMER_TICKET_LIST_PROJECTION, sort: TICKET_LIST_SORT, limit: criteria.limit });
    return docs.map(customerRowOf);
  }

  async countOpenOfContact(criteria: OpenTicketsOfContactCriteria): Promise<number> {
    const filter = openTicketsOfContactFilter(criteria);
    return filter === undefined ? 0 : this.tickets.driver.countDocuments(filter);
  }

  async openIdsOfContact(criteria: OpenTicketsOfContactCriteria & { readonly afterId?: string; readonly limit: number }): Promise<readonly string[]> {
    const filter = openTicketsOfContactFilter(criteria);
    if (filter === undefined) return [];
    const after = criteria.afterId === undefined ? undefined : canonicalUuid(criteria.afterId);
    if (criteria.afterId !== undefined && after === undefined) return [];
    const walk = after === undefined ? filter : { $and: [filter, { _id: { $gt: toBinary(after) } }] };
    const docs = await this.tickets.driver.find(walk, { projection: { _id: 1 }, sort: { _id: 1 }, limit: criteria.limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  /** ADR-0064 §5: one capped count per status, in parallel; each is the page's query for that status, so the T1 indexes that lead with the product and the status serve it. */
  async countByStatus(criteria: TicketCountCriteria, statusIds: readonly string[], cap: number): Promise<readonly TicketStatusCountRow[]> {
    return Promise.all(
      statusIds.map(async (statusId) => {
        const filter = ticketCountFilter(criteria, statusId);
        return { statusId, count: filter === undefined ? 0 : await this.tickets.driver.countDocuments(filter, { limit: cap }) };
      }),
    );
  }

  /**
   * ADR-0128 §3: the page's query (`ticketListFilter`: the same scope and filters, never widened), read through the chokepoint's cursor with only the fields of the
   * dimension, counted by value. The chokepoint offers no pipeline on purpose (an aggregation stage could read without the tenant's filter), so the group is made
   * here: exact, one small document per ticket the query lets through.
   */
  async countGrouped(criteria: TicketCountCriteria, dimension: TicketCountDimension): Promise<readonly TicketGroupCountRow[]> {
    const filter = ticketListFilter(criteria);
    if (filter === undefined) return [];
    const discarded = criteria.discarded === true;
    const groups = new Map<string, { key: string | null; productId: string | null; count: number }>();
    await this.tickets.driver.each(filter, { projection: dimensionProjection(dimension, discarded) }, (doc) => {
      const key = dimensionKeyOf(doc, dimension, discarded);
      const productId = dimension === 'statusId' || dimension === 'topicId' ? (doc.productId === null ? null : fromBinary(doc.productId)) : null; // their ids belong to a product
      const id = `${key}|${productId}`;
      const group = groups.get(id);
      if (group === undefined) groups.set(id, { key, productId, count: 1 });
      else group.count += 1;
    });
    return [...groups.values()];
  }

  /** ADR-0128 §4: the page's query read with only the date, each ticket put in its period `[boundaries[i], boundaries[i + 1])`, as `countGrouped` reads: one small document per ticket. */
  async countByBuckets(criteria: TicketCountCriteria, field: TicketCountDate, boundaries: readonly Date[]): Promise<readonly number[]> {
    const counts = Array.from({ length: Math.max(boundaries.length - 1, 0) }, () => 0);
    const filter = ticketListFilter(criteria);
    if (filter === undefined || counts.length === 0) return counts;
    const edges = boundaries.map((boundary) => boundary.getTime());
    await this.tickets.driver.each(filter, { projection: { [field]: 1 } }, (doc) => {
      const at = doc[field];
      if (!(at instanceof Date)) return; // a ticket not solved has no date
      const index = periodIndexOf(edges, at.getTime());
      if (index >= 0) counts[index] = (counts[index] as number) + 1;
    });
    return counts;
  }

  /** ADR-0161 §9: every agent that holds a ticket: a distinct over the index `tenantId, assigneeId` (a few seeks, not a scan). */
  async assigneeIdsInUse(): Promise<readonly string[]> {
    return assigneeIdsInUse(this.tickets);
  }

  async page(criteria: TicketListCriteria): Promise<readonly TicketListRow[]> {
    if (criteria.columnOrder !== undefined) return pageByColumn(this.tickets, criteria, criteria.columnOrder);
    const filter = ticketListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.tickets.driver.find(filter, { projection: projectionOf(criteria), sort: TICKET_LIST_SORTS[criteria.sort ?? 'newest'], limit: criteria.limit });
    return docs.map((doc) => rowOf(doc, criteria.customFieldColumns));
  }

  /** ADR-0082 §5: the page's query (`ticketListFilter`) narrowed to the ids, with the page's projection; the store has no order for an `$in`, so the ids give it. */
  async rowsByIds(criteria: TicketRowsCriteria, ids: readonly string[]): Promise<readonly TicketListRow[]> {
    const wanted = [...new Set(ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined))];
    const filter = ticketListFilter(criteria);
    if (wanted.length === 0 || filter === undefined) return [];
    const docs = await this.tickets.driver.find({ $and: [filter, { _id: { $in: wanted.map(toBinary) } }] }, { projection: projectionOf(criteria) });
    const rows = new Map(docs.map((doc) => [fromBinary(doc._id), doc]));
    return wanted.flatMap((id) => {
      const doc = rows.get(id);
      return doc === undefined ? [] : [rowOf(doc, criteria.customFieldColumns)];
    });
  }
}
