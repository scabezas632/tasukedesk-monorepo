import type { TicketColumnOrder, ContactTicketListCriteria, CustomerTicketListRow, OpenTicketsOfContactCriteria, TicketCountCriteria, TicketCountDate, TicketCountDimension, TicketGroupCountRow, TicketListCriteria, TicketListReader, TicketListRow, TicketRowsCriteria, TicketStatusCountRow } from '../../src/ticketing/application/ports/ticket-list.reader.js';
import { canSeeInScope } from '../../src/ticketing/application/ticket-visibility.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { customerSubjectOf, importedSourceOf } from '../../src/ticketing/domain/ticket.js';
import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';
import { PRIORITY_RANK } from '../../src/ticketing/domain/ticket-vocabulary.js';
import { NO_SLA_DUE, copyTicketSla, slaBreachAtOf, slaDueKeyOf } from '../../src/ticketing/domain/ticket-sla.js';
import { isSlaAtRiskAsOf } from '../../src/ticketing/application/sla-at-risk.js';
import type { CustomFieldFilter } from '../../src/ticketing/domain/ticket-custom-field-filter.js';
import type { TicketCustomFieldValue } from '../../src/ticketing/domain/ticket-custom-fields.js';
import { customFieldSortValueOf, TEXT_COLLATOR } from '../../src/ticketing/application/ticket-column-order.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

/**
 * ADR-0118 §10: whether a ticket's values match one custom field filter, as the store's `$elemMatch` does: a value of that field equal to the one asked, holding any
 * of the options asked (a MULTI_SELECT's list), or within the range, compared only with a bound of its own kind (a number with a number, a date text with a text).
 */
const matchesCustomField = (values: readonly TicketCustomFieldValue[], filter: CustomFieldFilter): boolean =>
  values.some((v) => {
    if (v.fieldId !== filter.fieldId) return false;
    const data = v.value;
    if (filter.match === 'EQUALS') return data === filter.value;
    if (filter.match === 'ANY_OF') return Array.isArray(data) ? data.some((item: string) => filter.values.includes(item)) : typeof data === 'string' && filter.values.includes(data);
    const within = (bound: number | string | undefined, ok: (a: number | string, b: number | string) => boolean) => bound === undefined || (typeof data === typeof bound && ok(data as number | string, bound));
    return (filter.gte !== undefined || filter.lte !== undefined) && within(filter.gte, (a, b) => a >= b) && within(filter.lte, (a, b) => a <= b);
  });

const rowOf = (snapshot: TicketSnapshot, companyTagIds: readonly string[], columns: readonly string[] | undefined): TicketListRow => {
  const { state } = snapshot;
  if (state.type === 'PENDING_TRIAGE' || snapshot.productId === null || snapshot.ownerTeamId === null) throw new Error('A list shows tickets of a product only');
  const place = state.type === 'PRODUCT' ? state : state.previous; // a discarded ticket is listed with the place it had
  if (place === null) throw new Error('A list shows tickets of a product only'); // discarded from triage: it never had one
  return {
    id: snapshot.id,
    number: snapshot.number,
    productId: snapshot.productId,
    ownerTeamId: snapshot.ownerTeamId,
    assigneeId: snapshot.assigneeId,
    statusId: place.statusId,
    statusCategory: place.statusCategory,
    priority: snapshot.priority,
    topicId: snapshot.topicId,
    source: snapshot.source,
    ...importedSourceOf(snapshot.importedFrom, snapshot.externalId),
    contact: { contactId: snapshot.contactId, displayName: snapshot.contact.displayName, companyId: snapshot.contact.companyId },
    createdAt: snapshot.createdAt,
    lastMessageAt: snapshot.lastMessageAt,
    messageCount: snapshot.messageCount,
    subject: snapshot.subject,
    excerpt: snapshot.excerpt,
    discard: state.type === 'DISCARDED' ? { reason: state.reason, discardedAt: state.discardedAt } : null,
    sla: copyTicketSla(snapshot.sla ?? null),
    workflowVersion: state.type === 'PRODUCT' ? state.workflowVersion : null, // ADR-0064 §5: a discarded ticket is in no workflow
    tagIds: [...snapshot.tagIds],
    companyTagIds: [...companyTagIds], // ADR-0091 §4: the read field, kept beside the ticket
    // ADR-0118 §10: the values of the columns asked for only, like the store
    ...(columns === undefined ? {} : { customFields: snapshot.customFields.filter((v) => columns.includes(v.fieldId)).map((v) => ({ ...v })) }),
    ...(snapshot.erasedAt instanceof Date ? { erasedAt: new Date(snapshot.erasedAt) } : {}),
    ...(snapshot.frozenAt instanceof Date ? { frozenAt: new Date(snapshot.frozenAt) } : {}),
  };
};

/** A row of the customer's list, for a ticket in a workflow; the query keeps only those (a discarded ticket is in no list, ADR-0024; one in triage has no product). */
const customerRowOf = (snapshot: TicketSnapshot & { state: { type: 'PRODUCT' } }): CustomerTicketListRow => {
  return {
    id: snapshot.id,
    number: snapshot.number,
    createdAt: snapshot.createdAt,
    origin: snapshot.origin === null ? null : { kind: snapshot.origin.kind, ticketId: snapshot.origin.ticketId },
    subject: customerSubjectOf(snapshot),
    statusCategory: snapshot.state.statusCategory,
    statusId: snapshot.state.statusId,
    productId: snapshot.productId as string, // a ticket in a workflow is a product's
    aliasLabel: snapshot.aliasLabel ?? null,
    ...(snapshot.solvedAt === null ? {} : { solvedAt: new Date(snapshot.solvedAt) }), // ADR-0107 §15, like the store
  };
};

/**
 * The same contract as the Mongo list reader, over the rows of the in-memory ticket repository: the scope and the filters decide which
 * tickets are rows at all (nothing is built and then dropped), the order is `(createdAt, id)` newest first and a value that is not an id
 * as a filter answers nothing, like the store that would throw on it.
 */
/** ADR-0128 §4: `[from, to)`, either end alone, as the store reads it. */
const inRange = (at: Date, from: Date | undefined, to: Date | undefined): boolean => (from === undefined || at >= from) && (to === undefined || at < to);

export class InMemoryTicketListReader implements TicketListReader {
  constructor(private readonly tickets: InMemoryTicketRepository) {}

  /** The tickets the scope and the filters let through, in the order of the sort, from the cursor on, whatever the size of the page: what `page` cuts and the counts count. */
  private matching(criteria: Omit<TicketListCriteria, 'limit'>): TicketSnapshot[] {
    const product = criteria.productId === undefined ? undefined : canonicalUuid(criteria.productId);
    // A filter of several values lets through any of them; one value among them that is not an id makes the page nothing, like the store that would throw on it.
    const teams = criteria.ownerTeamIds?.map((id) => canonicalUuid(id));
    const topics = criteria.topicIds?.map((id) => canonicalUuid(id));
    // ADR-0091 §4: any of the ticket's tags, any of its company's (the read field); a value that is not an id makes the page nothing, like the store.
    const tags = criteria.tagIds?.map((id) => canonicalUuid(id));
    const companyTags = criteria.companyTagIds?.map((id) => canonicalUuid(id));
    const status = criteria.statusId === undefined ? undefined : canonicalUuid(criteria.statusId);
    if (criteria.statusId !== undefined && status === undefined) return []; // not an id: nothing, like the store
    const statuses = criteria.statusIds?.map((id) => canonicalUuid(id));
    if (statuses?.some((id) => id === undefined) === true) return []; // one that is not an id: nothing, like the store
    const [company, contact] = [criteria.companyId === undefined ? undefined : canonicalUuid(criteria.companyId), criteria.contactId === undefined ? undefined : canonicalUuid(criteria.contactId)];
    if ((criteria.companyId !== undefined && company === undefined) || (criteria.contactId !== undefined && contact === undefined)) return [];
    const bulletin = typeof criteria.bulletinId === 'string' ? canonicalUuid(criteria.bulletinId) : criteria.bulletinId; // `null`: the tickets linked to none
    if (typeof criteria.bulletinId === 'string' && bulletin === undefined) return []; // not an id: nothing, like the store
    const assignees = criteria.assignees?.map((assignee) => (assignee === 'UNASSIGNED' ? null : canonicalUuid(assignee.agentId)));
    if ((criteria.productId !== undefined && product === undefined) || [teams, topics, tags, companyTags, assignees].some((values) => values?.some((id) => id === undefined) === true)) return [];
    const { after } = criteria;
    if (after !== undefined && canonicalUuid(after.id) === undefined) return []; // a cursor whose id is not an id answers nothing, like the store
    const sort = criteria.sort ?? 'newest';
    const wanted = criteria.discarded === true ? 'DISCARDED' : 'PRODUCT';
    const placeOf = (s: TicketSnapshot) => (s.state.type === 'PRODUCT' ? s.state : s.state.type === 'DISCARDED' ? s.state.previous : undefined);
    const time = (s: { readonly createdAt: Date }): number => s.createdAt.getTime();
    // The keyset of each sort: the tickets that come AFTER the cursor in the order of the list.
    const newestFirst = (a: TicketSnapshot, b: TicketSnapshot): number => time(b) - time(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const afterCursor = (s: TicketSnapshot): boolean => {
      if (after === undefined) return true;
      const [at, id] = [time(after), after.id];
      if (sort === 'triage') {
        if (after.slaDueKey === undefined) return false; // no place to start without it, like the store
        const [rank, last, active] = [PRIORITY_RANK[s.priority], after.priorityRank ?? -1, s.lastMessageAt.getTime()];
        const [due, lastDue] = [slaDueKeyOf(s.sla ?? null).getTime(), after.slaDueKey.getTime()];
        // the cursor's instant is the last activity of its ticket
        return rank > last || (rank === last && (due > lastDue || (due === lastDue && (active > at || (active === at && s.id > id)))));
      }
      if (sort === 'oldest') return time(s) > at || (time(s) === at && s.id > id);
      if (sort === 'due') {
        if (after.slaDueKey === undefined) return false; // no place to start without it, like the store
        const [due, lastDue] = [slaDueKeyOf(s.sla ?? null).getTime(), after.slaDueKey.getTime()];
        return due > lastDue || (due === lastDue && s.id > id);
      }
      const newer = time(s) < at || (time(s) === at && s.id < id);
      if (sort === 'newest') return newer;
      const [rank, last] = [PRIORITY_RANK[s.priority], after.priorityRank ?? -1];
      return rank > last || (rank === last && newer);
    };
    const order = (a: TicketSnapshot, b: TicketSnapshot): number => {
      if (sort === 'oldest') return time(a) - time(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (sort === 'priority') return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || newestFirst(a, b);
      if (sort === 'due') return slaDueKeyOf(a.sla ?? null).getTime() - slaDueKeyOf(b.sla ?? null).getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      if (sort === 'triage') {
        const due = (t: TicketSnapshot): number => slaDueKeyOf(t.sla ?? null).getTime();
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || due(a) - due(b) || a.lastMessageAt.getTime() - b.lastMessageAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      }
      return newestFirst(a, b);
    };
    const rows = this.tickets
      .snapshots()
      .filter((s) => s.state.type === wanted && canSeeInScope(criteria.scope, s))
      .filter((s) => product === undefined || s.productId === product)
      .filter((s) => teams === undefined || (s.ownerTeamId !== null && teams.includes(s.ownerTeamId)))
      .filter((s) => criteria.statusCategories === undefined || criteria.statusCategories.some((category) => placeOf(s)?.statusCategory === category))
      .filter((s) => status === undefined || placeOf(s)?.statusId === status)
      .filter((s) => statuses === undefined || statuses.includes(placeOf(s)?.statusId))
      .filter((s) => assignees === undefined || assignees.includes(s.assigneeId))
      .filter((s) => criteria.withoutFrozen !== true || !(s.frozenAt instanceof Date))
      .filter((s) => criteria.number === undefined || s.number === criteria.number)
      .filter((s) => criteria.imported === undefined || (s.importedFrom === criteria.imported.from && s.source === 'EMAIL' && s.externalId === criteria.imported.externalId))
      .filter((s) => criteria.priorities === undefined || criteria.priorities.includes(s.priority))
      .filter((s) => criteria.sources === undefined || criteria.sources.includes(s.source))
      .filter((s) => topics === undefined || (s.topicId !== null && topics.includes(s.topicId)))
      .filter((s) => tags === undefined || s.tagIds.some((id) => tags.includes(id)))
      .filter((s) => companyTags === undefined || this.tickets.companyTagIdsOf(s.id).some((id) => companyTags.includes(id)))
      .filter((s) => company === undefined || s.contact.companyId === company)
      .filter((s) => bulletin === undefined || s.bulletinId === bulletin)
      .filter((s) => contact === undefined || s.contactId === contact)
      .filter((s) => {
        if (criteria.breachedAsOf === undefined) return true;
        const breachAt = slaBreachAtOf(s.sla ?? null);
        return breachAt !== null && breachAt <= criteria.breachedAsOf;
      })
      .filter((s) => criteria.slaAtRiskAsOf === undefined || isSlaAtRiskAsOf(s.sla ?? null, criteria.slaAtRiskAsOf))
      .filter((s) => {
        if (criteria.slaAtRiskOnlyAsOf === undefined) return true;
        const breachAt = slaBreachAtOf(s.sla ?? null);
        return isSlaAtRiskAsOf(s.sla ?? null, criteria.slaAtRiskOnlyAsOf) && (breachAt === null || breachAt > criteria.slaAtRiskOnlyAsOf);
      })
      .filter((s) => inRange(new Date(s.createdAt), criteria.createdFrom, criteria.createdTo))
      .filter((s) => (criteria.solvedFrom === undefined && criteria.solvedTo === undefined) || (s.solvedAt !== null && inRange(new Date(s.solvedAt), criteria.solvedFrom, criteria.solvedTo)))
      .filter((s) => criteria.customFields === undefined || criteria.customFields.every((filter) => matchesCustomField(s.customFields, filter)))
      .filter((s) => criteria.columnOrder !== undefined || afterCursor(s))
      .sort(criteria.columnOrder !== undefined ? () => 0 : order);
    return rows;
  }

  /**
   * ADR-0161 §5, §9: the tickets of the query in the order of a column, from the place of `columnAfter` on: no value last in both directions, a tie in the order of triage
   * (`priorityRank, slaDueKey, lastMessageAt, id`, ascending whatever the direction). The store reads it segment by segment; this sorts what the filters let through.
   */
  private byColumn(criteria: TicketListCriteria, order: TicketColumnOrder): TicketSnapshot[] {
    const rank = (s: TicketSnapshot): number => PRIORITY_RANK[s.priority];
    const due = (s: TicketSnapshot): number => slaDueKeyOf(s.sla ?? null).getTime();
    const sign = (direction: 'asc' | 'desc'): number => (direction === 'asc' ? 1 : -1);
    const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
    const triage = (a: TicketSnapshot, b: TicketSnapshot): number => rank(a) - rank(b) || due(a) - due(b) || a.lastMessageAt.getTime() - b.lastMessageAt.getTime() || byId(a.id, b.id);
    const placeOf = (s: TicketSnapshot) => (s.state.type === 'PRODUCT' ? s.state : s.state.type === 'DISCARDED' ? s.state.previous : null);
    // The value of a ticket in the order: a group's place, or the value to compare (`null`: none, so last). Groups not listed are not in the answer (`undefined`).
    const valueOf = (s: TicketSnapshot): number | string | null | undefined => {
      switch (order.by) {
        case 'priority':
          return rank(s);
        case 'status': {
          const at = order.groups.indexOf(placeOf(s)?.statusId ?? '');
          return at < 0 ? undefined : at;
        }
        case 'assignee': {
          if (s.assigneeId === null) return order.groups.length; // nobody: after every listed agent
          const at = order.groups.indexOf(s.assigneeId);
          return at < 0 ? undefined : at;
        }
        case 'subject':
          return s.subject;
        case 'due':
          return due(s) === NO_SLA_DUE.getTime() ? null : due(s);
        case 'lastMessage':
          return s.lastMessageAt.getTime();
        case 'customField':
          return customFieldSortValueOf(order.field, s.customFields);
      }
    };
    const direction = 'direction' in order ? order.direction : 'asc'; // a group order is already in the direction asked
    const isText = order.by === 'subject' || (order.by === 'customField' && order.field.type === 'TEXT');
    const compareValues = (a: number | string, b: number | string): number => (isText ? TEXT_COLLATOR.compare(String(a), String(b)) : typeof a === 'number' && typeof b === 'number' ? a - b : a < b ? -1 : a > b ? 1 : 0);
    const compare = (a: TicketSnapshot, b: TicketSnapshot): number => {
      const [va, vb] = [valueOf(a) ?? null, valueOf(b) ?? null];
      if (va === null || vb === null) return va === vb ? triage(a, b) : va === null ? 1 : -1; // no value last in both directions
      return sign(direction) * compareValues(va, vb) || triage(a, b);
    };
    const rows = this.matching({ ...criteria, columnOrder: order }).filter((s) => valueOf(s) !== undefined || (order.by !== 'status' && order.by !== 'assignee')).sort(compare);
    const last = criteria.columnAfter;
    if (last === undefined) return rows;
    const lastSnapshot = this.tickets.snapshots().find((s) => s.id === last.id);
    // The position is the row read again: its place now, wherever the ticket is (a ticket changed meanwhile moves the page, pages are no snapshot).
    const at = lastSnapshot === undefined ? undefined : rows.findIndex((s) => s.id === last.id);
    if (lastSnapshot !== undefined && at !== undefined && at >= 0) return rows.slice(at + 1);
    return rows.filter((s) => lastSnapshot !== undefined && compare(s, lastSnapshot) > 0);
  }

  page(criteria: TicketListCriteria): Promise<readonly TicketListRow[]> {
    const rows = (criteria.columnOrder === undefined ? this.matching(criteria) : this.byColumn(criteria, criteria.columnOrder)).slice(0, criteria.limit);
    const columns = criteria.customFieldColumns?.flatMap((id) => canonicalUuid(id) ?? []);
    return Promise.resolve(rows.map((s) => rowOf(s, this.tickets.companyTagIdsOf(s.id), columns)));
  }

  /** ADR-0082 §5: the page's query (the same scope and filters) narrowed to the ids, in their order, each once; a value that is not an id answers nothing, like the store. */
  async rowsByIds(criteria: TicketRowsCriteria, ids: readonly string[]): Promise<readonly TicketListRow[]> {
    const wanted = [...new Set(ids.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined))];
    const all = this.tickets.snapshots().length;
    if (wanted.length === 0 || all === 0) return []; // nothing to read, and a page of 0 is no page
    const rows = new Map((await this.page({ ...criteria, limit: all })).map((row) => [row.id, row]));
    return wanted.flatMap((id) => {
      const row = rows.get(id);
      return row === undefined ? [] : [row];
    });
  }

  /** ADR-0161 §9: the agents that hold any ticket, in no order. */
  assigneeIdsInUse(): Promise<readonly string[]> {
    return Promise.resolve([...new Set(this.tickets.snapshots().flatMap((s) => (s.assigneeId === null ? [] : [s.assigneeId])))]);
  }

  /** ADR-0064 §5: the page's query for each status, every ticket of it, cut at the cap: the same scope and filters as `page`, so a count never holds what a page would not show. */
  async countByStatus(criteria: TicketCountCriteria, statusIds: readonly string[], cap: number): Promise<readonly TicketStatusCountRow[]> {
    const all = this.tickets.snapshots().length;
    return Promise.all(statusIds.map(async (statusId) => ({ statusId, count: Math.min((await this.page({ ...criteria, statusId, limit: all })).length, cap) })));
  }

  /** ADR-0128 §3: the tickets the page's query lets through, counted by the value of one dimension (of the place a discarded ticket had, like the list); every value with tickets is a row. */
  countGrouped(criteria: TicketCountCriteria, dimension: TicketCountDimension): Promise<readonly TicketGroupCountRow[]> {
    const groups = new Map<string, { key: string | null; productId: string | null; count: number }>();
    for (const s of this.matching(criteria)) {
      const place = s.state.type === 'PRODUCT' ? s.state : s.state.type === 'DISCARDED' ? s.state.previous : null;
      const key = { statusCategory: place?.statusCategory, statusId: place?.statusId, priority: s.priority, topicId: s.topicId, productId: s.productId, assigneeId: s.assigneeId }[dimension] ?? null;
      const productId = dimension === 'statusId' || dimension === 'topicId' ? s.productId : null; // their ids belong to a product
      const id = `${key}|${productId}`;
      const group = groups.get(id) ?? { key, productId, count: 0 };
      groups.set(id, { ...group, count: group.count + 1 });
    }
    return Promise.resolve([...groups.values()]);
  }

  /** ADR-0128 §4: the tickets the page's query lets through, counted in each period `[boundaries[i], boundaries[i + 1])` of their creation or of their last resolution. */
  countByBuckets(criteria: TicketCountCriteria, field: TicketCountDate, boundaries: readonly Date[]): Promise<readonly number[]> {
    const counts = Array.from({ length: Math.max(boundaries.length - 1, 0) }, () => 0);
    for (const s of this.matching(criteria)) {
      const at = s[field];
      if (at === null) continue; // not solved: no date
      const index = counts.findIndex((_, i) => at >= (boundaries[i] as Date) && at < (boundaries[i + 1] as Date));
      if (index >= 0) counts[index] = (counts[index] as number) + 1;
    }
    return Promise.resolve(counts);
  }

  /** The other open tickets of a contact in a product (ADR-0041), as the store counts them: in a workflow, neither SOLVED nor CLOSED, inside the scope; a value that is not an id counts nothing. */
  private openOfContact(criteria: OpenTicketsOfContactCriteria): TicketSnapshot[] {
    const [contact, product, excluded] = [canonicalUuid(criteria.contactId), canonicalUuid(criteria.productId), canonicalUuid(criteria.excludeTicketId)];
    if (contact === undefined || product === undefined || excluded === undefined) return [];
    return this.tickets
      .snapshots()
      .filter((s) => s.state.type === 'PRODUCT' && s.state.statusCategory !== 'SOLVED' && s.state.statusCategory !== 'CLOSED')
      .filter((s) => s.contactId === contact && s.productId === product && s.id !== excluded && canSeeInScope(criteria.scope, s))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  countOpenOfContact(criteria: OpenTicketsOfContactCriteria): Promise<number> {
    return Promise.resolve(this.openOfContact(criteria).length);
  }

  openIdsOfContact(criteria: OpenTicketsOfContactCriteria & { readonly afterId?: string; readonly limit: number }): Promise<readonly string[]> {
    const after = criteria.afterId === undefined ? undefined : canonicalUuid(criteria.afterId);
    if (criteria.afterId !== undefined && after === undefined) return Promise.resolve([]);
    return Promise.resolve(
      this.openOfContact(criteria)
        .filter((s) => after === undefined || s.id > after)
        .slice(0, criteria.limit)
        .map((s) => s.id),
    );
  }

  /** The customer's pages: the contact and the product decide which tickets are rows at all, and a value that is not an id answers nothing, like the store. */
  pageOfContact(criteria: ContactTicketListCriteria): Promise<readonly CustomerTicketListRow[]> {
    const contact = canonicalUuid(criteria.contactId);
    const { after } = criteria;
    if (contact === undefined || (after !== undefined && canonicalUuid(after.id) === undefined)) return Promise.resolve([]);
    // ADR-0116 §9: a group's customer reaches the member products and the tickets that entered through the group; a value that is not an id reaches nothing.
    const reach = 'groupId' in criteria
      ? { products: criteria.memberProductIds.map((id) => canonicalUuid(id)).filter((id): id is string => id !== undefined), groupId: canonicalUuid(criteria.groupId) }
      : { products: [canonicalUuid(criteria.productId)].filter((id): id is string => id !== undefined), groupId: undefined };
    if ('groupId' in criteria && reach.groupId === undefined) return Promise.resolve([]);
    const reached = (s: TicketSnapshot): boolean => (s.productId !== null && reach.products.includes(s.productId)) || (reach.groupId !== undefined && s.groupId === reach.groupId);
    const rows = this.tickets
      .snapshots()
      .filter((s): s is TicketSnapshot & { state: { type: 'PRODUCT' } } => s.state.type === 'PRODUCT' && s.contactId === contact && reached(s) && s.source !== 'INTERNAL') // ADR-0110 §2
      .filter((s) => after === undefined || s.createdAt.getTime() < after.createdAt.getTime() || (s.createdAt.getTime() === after.createdAt.getTime() && s.id < after.id))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, criteria.limit);
    return Promise.resolve(rows.map(customerRowOf));
  }
}
