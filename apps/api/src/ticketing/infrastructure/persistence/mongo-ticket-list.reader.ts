import type { Model } from 'mongoose';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketListCriteria, TicketListReader, TicketListRow } from '../../application/ports/ticket-list.reader.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { TicketPriority, TicketSource } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

/** The order of the list: newest first, the id breaking a tie of instants. Both never change, so a page is the same page whatever happens to the tickets. */
export const TICKET_LIST_SORT = { createdAt: -1, _id: -1 } as const;

/** What the store reads of a ticket for a list: everything but the address of the requester (golden rule 7: the list does not need it, so it is not even read). */
export const TICKET_LIST_PROJECTION = { 'contact.pii.email': 0 } as const;

type Clause = Record<string, unknown>;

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
export function ticketListFilter(criteria: TicketListCriteria): Clause | undefined {
  const { scope } = criteria;
  const visible: Clause[] = [];
  if (scope.supervisedProductIds.length > 0) visible.push({ productId: { $in: scope.supervisedProductIds.map(toBinary) } });
  if (scope.memberProductIds.length > 0 && scope.teamIds.length > 0) visible.push({ productId: { $in: scope.memberProductIds.map(toBinary) }, ownerTeamId: { $in: scope.teamIds.map(toBinary) } });
  if (visible.length === 0) return undefined;

  const clauses: Clause[] = [
    { state: 'PRODUCT', ownerTeamId: { $type: 'binData' }, statusId: { $type: 'binData' }, statusCategory: { $type: 'string' } }, // what `rowOf` needs; the scope asks for the product
    visible.length === 1 ? (visible[0] as Clause) : { $or: visible },
  ];
  const [productId, ownerTeamId] = [criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId), criteria.ownerTeamId === undefined ? undefined : canonicalUuid(criteria.ownerTeamId)];
  if ((criteria.productId !== undefined && productId === undefined) || (criteria.ownerTeamId !== undefined && ownerTeamId === undefined)) return undefined;
  if (productId !== undefined) clauses.push({ productId: toBinary(productId) });
  if (ownerTeamId !== undefined) clauses.push({ ownerTeamId: toBinary(ownerTeamId) });
  if (criteria.statusCategory !== undefined) clauses.push({ statusCategory: criteria.statusCategory });
  if (criteria.assignee === 'UNASSIGNED') clauses.push({ assigneeId: null });
  else if (criteria.assignee !== undefined) {
    const assignee = canonicalUuid(criteria.assignee.agentId);
    if (assignee === undefined) return undefined;
    clauses.push({ assigneeId: toBinary(assignee) });
  }
  if (criteria.after !== undefined) {
    const { createdAt } = criteria.after;
    const id = canonicalUuid(criteria.after.id);
    if (id === undefined) return undefined;
    clauses.push({ $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: toBinary(id) } }] });
  }
  return { $and: clauses };
}

const rowOf = (doc: TicketDoc): TicketListRow => {
  if (doc.productId === null || doc.ownerTeamId === null || doc.statusId === null || doc.statusCategory === null) throw new Error(`The ticket ${fromBinary(doc._id)} is listed but is not a product ticket in a workflow`); // the query only asks for them
  return {
    id: fromBinary(doc._id),
    number: doc.number,
    productId: fromBinary(doc.productId),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    assigneeId: doc.assigneeId === null ? null : fromBinary(doc.assigneeId),
    statusId: fromBinary(doc.statusId),
    statusCategory: doc.statusCategory as StatusCategory,
    priority: doc.priority as TicketPriority,
    topicId: doc.topicId === null ? null : fromBinary(doc.topicId),
    source: doc.source as TicketSource,
    contact: { contactId: fromBinary(doc.contactId), displayName: doc.contact.pii.displayName, companyId: doc.contact.companyId === null ? null : fromBinary(doc.contact.companyId) },
    createdAt: doc.createdAt,
    lastMessageAt: doc.lastMessageAt,
    messageCount: doc.messageCount,
  };
};

export class MongoTicketListReader implements TicketListReader {
  constructor(private readonly tickets: Model<TicketDoc>) {}

  async page(criteria: TicketListCriteria): Promise<readonly TicketListRow[]> {
    const filter = ticketListFilter(criteria);
    if (filter === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.tickets.collection.find(filter, { projection: TICKET_LIST_PROJECTION, sort: TICKET_LIST_SORT, limit: criteria.limit }).toArray();
    return (docs as unknown as TicketDoc[]).map(rowOf);
  }
}
