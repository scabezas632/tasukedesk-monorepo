import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CustomFieldColumnOrder, CustomFieldSortField, DirectedColumnOrder, GroupedColumnOrder, TicketColumnOrder, TicketListCriteria, TicketListRow } from '../../application/ports/ticket-list.reader.js';
import { customFieldSortValueOf } from '../../application/ticket-column-order.js';
import { NO_SLA_DUE, slaDueKeyOf } from '../../domain/ticket-sla.js';
import { PRIORITY_RANK } from '../../domain/ticket-vocabulary.js';
import { keysetAfter, projectionOf, rowOf, ticketListFilter } from './mongo-ticket-list.reader.js';
import type { Clause } from './mongo-ticket-list.reader.js';
import type { TicketDoc } from './ticket.schema.js';

/** ADR-0161 §5: text is compared without telling letter case or accents apart, by the rules of Spanish. The index of the subject has the same collation. */
export const SUBJECT_COLLATION = { locale: 'es', strength: 1 } as const;

type Sort = Record<string, 1 | -1>;

/** The order of triage (`priorityRank, slaDueKey, lastMessageAt, _id`, ascending): what a tie goes on in, whatever the direction of the column. */
const TRIAGE: Sort = { priorityRank: 1, slaDueKey: 1, lastMessageAt: 1, _id: 1 };

/**
 * One piece of an order, read on its own: the tickets of a group (one priority, one status, one agent) or the ones with a value / without one, in the sort that gives their order
 * through an index, and from where the previous page ended when the last row is in it. Segments are read one after another until the page is full (ADR-0161 §9).
 */
interface Segment {
  readonly where: Clause;
  readonly sort: Sort;
  readonly after?: Clause;
  readonly collation?: typeof SUBJECT_COLLATION;
}

/** The keyset of `fields` (compared ascending, in order) after the values of the last row: «a greater first field, or equal and a greater second...». */
function tiesAfter(fields: readonly (readonly [string, unknown])[]): Clause {
  return { $or: fields.map(([name, value], at) => ({ $and: [...fields.slice(0, at).map(([before, v]) => ({ [before]: v })), { [name]: { $gt: value } }] })) };
}

/** What the last row holds on each key of triage, as the stored document does. */
const triageValuesOf = (row: TicketListRow) => ({
  rank: PRIORITY_RANK[row.priority],
  due: slaDueKeyOf(row.sla),
  last: row.lastMessageAt,
  id: toBinary(row.id),
});

/** The tickets of the last row's group that come after it, in the order of triage: where a group continues. */
function triageAfter(row: TicketListRow): Clause | undefined {
  return keysetAfter('triage', { createdAt: row.lastMessageAt, id: row.id, priorityRank: PRIORITY_RANK[row.priority], slaDueKey: slaDueKeyOf(row.sla) });
}

/** A group order (`priority`, `status`, `assignee`): one segment per group, each in the order of triage, the last row's group continuing and the ones before it skipped. */
function groupSegments(criteria: TicketListCriteria, order: DirectedColumnOrder | GroupedColumnOrder): Segment[] {
  const discarded = criteria.discarded === true;
  const keys: { readonly where: Clause; readonly holds: (row: TicketListRow) => boolean }[] = [];
  if (!('groups' in order)) {
    const ranks = [0, 1, 2, 3];
    for (const rank of order.direction === 'desc' ? ranks.reverse() : ranks) keys.push({ where: { priorityRank: rank }, holds: (row) => PRIORITY_RANK[row.priority] === rank });
  } else if (order.by === 'status') {
    for (const id of order.groups) {
      const statusId = canonicalUuid(id);
      if (statusId !== undefined) keys.push({ where: { [discarded ? 'discard.previous.statusId' : 'statusId']: toBinary(statusId) }, holds: (row) => row.statusId === statusId });
    }
  } else {
    for (const id of order.groups) {
      const agentId = canonicalUuid(id);
      if (agentId !== undefined) keys.push({ where: { assigneeId: toBinary(agentId) }, holds: (row) => row.assigneeId === agentId });
    }
    keys.push({ where: { assigneeId: null }, holds: (row) => row.assigneeId === null }); // nobody: last in both directions
  }
  const last = criteria.columnAfter;
  const from = last === undefined ? 0 : keys.findIndex((key) => key.holds(last));
  // A last row in no listed group (an agent not listed): only nobody remains after it; for a status or a priority, nothing.
  const start = from >= 0 ? from : order.by === 'assignee' ? keys.length - 1 : keys.length;
  return keys.slice(start).map((key, at): Segment => {
    const after = at === 0 && from >= 0 && last !== undefined ? triageAfter(last) : undefined;
    return { where: key.where, sort: TRIAGE, ...(after === undefined ? {} : { after }) };
  });
}

/** `subject`, `due` and `lastMessage`: the tickets with a value by it in the direction, the ties in triage, then the ones without one in triage. */
function valueSegments(order: DirectedColumnOrder, last: TicketListRow | undefined): Segment[] {
  const op = order.direction === 'asc' ? '$gt' : '$lt';
  const way: 1 | -1 = order.direction === 'asc' ? 1 : -1;
  const t = last === undefined ? undefined : triageValuesOf(last);
  if (order.by === 'lastMessage') {
    const ties = t === undefined ? undefined : tiesAfter([['priorityRank', t.rank], ['slaDueKey', t.due], ['_id', t.id]]);
    const after = last === undefined || t === undefined || ties === undefined ? undefined : { $or: [{ lastMessageAt: { [op]: t.last } }, { $and: [{ lastMessageAt: t.last }, ties] }] };
    return [{ where: {}, sort: { lastMessageAt: way, priorityRank: 1, slaDueKey: 1, _id: 1 }, ...(after === undefined ? {} : { after }) }];
  }
  if (order.by === 'due') {
    const ties = t === undefined ? undefined : tiesAfter([['priorityRank', t.rank], ['lastMessageAt', t.last], ['_id', t.id]]);
    const hasValue = last !== undefined && t !== undefined && t.due.getTime() < NO_SLA_DUE.getTime();
    const withValue: Segment = { where: { slaDueKey: { $lt: NO_SLA_DUE } }, sort: { slaDueKey: way, priorityRank: 1, lastMessageAt: 1, _id: 1 }, ...(hasValue && t !== undefined && ties !== undefined ? { after: { $or: [{ slaDueKey: { [op]: t.due } }, { $and: [{ slaDueKey: t.due }, ties] }] } } : {}) };
    const without: Segment = { where: { slaDueKey: NO_SLA_DUE }, sort: { priorityRank: 1, lastMessageAt: 1, _id: 1 }, ...(last !== undefined && !hasValue && ties !== undefined ? { after: ties } : {}) };
    return hasValue || last === undefined ? [withValue, without] : [without];
  }
  // subject: the text with the collation of the index; a ticket without one (null or absent) comes last, in triage.
  const hasValue = last !== undefined && last.subject !== null;
  const triage = last === undefined ? undefined : triageAfter(last);
  const ties = t === undefined ? undefined : tiesAfter([['priorityRank', t.rank], ['slaDueKey', t.due], ['lastMessageAt', t.last], ['_id', t.id]]);
  const withValue: Segment = {
    where: { 'pii.subject': { $type: 'string' } },
    sort: { 'pii.subject': way, ...TRIAGE },
    collation: SUBJECT_COLLATION,
    ...(hasValue && ties !== undefined ? { after: { $or: [{ 'pii.subject': { [op]: last.subject } }, { $and: [{ 'pii.subject': last.subject }, ties] }] } } : {}),
  };
  const without: Segment = { where: { 'pii.subject': null }, sort: TRIAGE, collation: SUBJECT_COLLATION, ...(last !== undefined && !hasValue && triage !== undefined ? { after: triage } : {}) };
  return hasValue || last === undefined ? [withValue, without] : [without];
}

/**
 * Reads the segments one after another until `limit` rows: a few at a time (1, 2, 4, 8, ...), each asking only for what is still missing, so a list with many groups is not
 * one round trip per group and a page that the first group fills reads only that one. Each segment is a point in an index (an equality prefix and a sort the index gives), so
 * an empty group costs a seek, not a scan.
 */
async function readSegments(segments: readonly Segment[], limit: number, read: (segment: Segment, missing: number) => Promise<TicketDoc[]>): Promise<TicketDoc[]> {
  const rows: TicketDoc[] = [];
  let next = 0;
  let width = 1;
  while (rows.length < limit && next < segments.length) {
    const batch = segments.slice(next, next + width);
    next += width;
    width *= 2;
    const missing = limit - rows.length;
    for (const part of await Promise.all(batch.map((segment) => read(segment, missing)))) rows.push(...part);
  }
  return rows.slice(0, limit);
}

/**
 * ADR-0161 §9, `customField`: one aggregation over the tickets that pass the filters (the fields are each organization's, so no index of its own): the value of the field
 * is computed per ticket (the same rule as `customFieldSortValueOf`), then sorted with the ones without a value last in both directions, a tie in triage, and cut at the page.
 * TEXT values live under `pii.customFieldTexts`. The tenant's `$match` is the chokepoint's, first.
 */
function valueExpressionOf(field: CustomFieldSortField): unknown {
  const value = '$__e.value';
  const nonEmptyText = { $and: [{ $eq: [{ $type: value }, 'string'] }, { $ne: [value, ''] }] };
  const nonEmptyList = { $and: [{ $isArray: value }, { $gt: [{ $size: { $ifNull: [value, []] } }, 0] }] };
  const options = { $literal: [...field.options] };
  const place = (of: unknown) => ({ $let: { vars: { at: { $indexOfArray: [options, of] } }, in: { $cond: [{ $lt: ['$$at', 0] }, field.options.length, '$$at'] } } });
  switch (field.type) {
    case 'NUMBER':
      return { $cond: [{ $isNumber: value }, value, null] };
    case 'DATE':
      return { $cond: [nonEmptyText, value, null] };
    case 'TEXT': {
      const text = { $ifNull: [value, '$__t.value'] };
      return { $cond: [{ $and: [{ $eq: [{ $type: text }, 'string'] }, { $ne: [text, ''] }] }, text, null] };
    }
    case 'CHECKBOX':
      return { $switch: { branches: [{ case: { $eq: [value, true] }, then: 1 }, { case: { $eq: [value, false] }, then: 0 }], default: null } };
    case 'SELECT':
      return { $cond: [nonEmptyText, place(value), null] };
    case 'MULTI_SELECT':
      return { $cond: [nonEmptyList, { $min: { $map: { input: value, as: 'v', in: place('$$v') } } }, null] };
    case 'FILE':
      return { $cond: [nonEmptyList, 1, null] };
  }
}

async function pageByCustomField(tickets: TenantScopedCollection<TicketDoc>, criteria: TicketListCriteria, order: CustomFieldColumnOrder, filter: Clause): Promise<TicketListRow[]> {
  const fieldId = canonicalUuid(order.field.fieldId);
  if (fieldId === undefined) return [];
  const [id, way] = [toBinary(fieldId), order.direction === 'asc' ? 1 : -1] as const;
  const op = order.direction === 'asc' ? '$gt' : '$lt';
  const last = criteria.columnAfter;
  const lastValue = last === undefined ? undefined : customFieldSortValueOf(order.field, last.customFields);
  let after: Clause | undefined;
  if (last !== undefined) {
    const t = triageValuesOf(last);
    const ties = tiesAfter([['priorityRank', t.rank], ['slaDueKey', t.due], ['lastMessageAt', t.last], ['_id', t.id]]);
    after = lastValue === null || lastValue === undefined ? { $and: [{ __has: 0 }, ties] } : { $or: [{ __has: 1, __v: { [op]: lastValue } }, { $and: [{ __has: 1, __v: lastValue }, ties] }, { __has: 0 }] };
  }
  const hidden = { __e: 0, __t: 0, __v: 0, __has: 0, ...projectionOf(criteria) } as Record<string, 0 | 1>;
  const docs = await tickets.driver.aggregate<TicketDoc>(
    filter,
    [
      { $addFields: { __e: { $first: { $filter: { input: { $ifNull: ['$customFields', []] }, as: 'e', cond: { $eq: ['$$e.fieldId', id] } } } }, __t: { $first: { $filter: { input: { $ifNull: ['$pii.customFieldTexts', []] }, as: 't', cond: { $eq: ['$$t.fieldId', id] } } } } } },
      { $addFields: { __v: { $ifNull: [valueExpressionOf(order.field), null] } } },
      { $addFields: { __has: { $cond: [{ $eq: ['$__v', null] }, 0, 1] } } },
      ...(after === undefined ? [] : [{ $match: after }]),
      { $sort: { __has: -1, __v: way, ...TRIAGE } },
      { $limit: criteria.limit },
      { $project: hidden },
    ],
    { ...(order.field.type === 'TEXT' ? { collation: SUBJECT_COLLATION } : {}), allowDiskUse: true },
  );
  return docs.map((doc) => rowOf(doc, criteria.customFieldColumns));
}

/** ADR-0161 §9: a page in the order of a column. The scope and the filters are the query's, as in every page; the order is data the use case resolved. */
export async function pageByColumn(tickets: TenantScopedCollection<TicketDoc>, criteria: TicketListCriteria, order: TicketColumnOrder): Promise<TicketListRow[]> {
  const filter = ticketListFilter({ ...criteria, ...(criteria.after === undefined ? {} : { after: undefined }) } as Omit<TicketListCriteria, 'limit'>);
  if (filter === undefined) return [];
  if (order.by === 'customField') return pageByCustomField(tickets, criteria, order, filter);
  const segments = order.by === 'priority' || order.by === 'status' || order.by === 'assignee' ? groupSegments(criteria, order) : valueSegments(order as DirectedColumnOrder, criteria.columnAfter);
  const docs = await readSegments(segments, criteria.limit, (segment, missing) =>
    tickets.driver.find({ $and: [filter, segment.where, ...(segment.after === undefined ? [] : [segment.after])] }, { projection: projectionOf(criteria), sort: segment.sort, limit: missing, ...(segment.collation === undefined ? {} : { collation: segment.collation }) }),
  );
  return docs.map((doc) => rowOf(doc, criteria.customFieldColumns));
}

/** ADR-0161 §9: the agents that hold a ticket, by a distinct over `{ tenantId, assigneeId }`: the first match is the tenant's, and the group reads one key per agent. */
export async function assigneeIdsInUse(tickets: TenantScopedCollection<TicketDoc>): Promise<string[]> {
  const groups = await tickets.driver.aggregate<{ _id: TicketDoc['assigneeId'] }>({ assigneeId: { $type: 'binData' } }, [{ $group: { _id: '$assigneeId' } }]);
  return groups.flatMap((group) => (group._id === null || group._id === undefined ? [] : [fromBinary(group._id)]));
}
