import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { CommonReply } from '../../domain/common-reply.js';
import type { CommonReplyGroup, CommonReplySnapshot, CommonReplyTicket, CommonReplyTicketResult } from '../../domain/common-reply.js';
import type { CommonReplyRepository } from '../../domain/common-reply.repository.js';
import type { CommonReplyDoc, CommonReplyTicketDoc } from './common-reply.schema.js';

const AGGREGATE_TYPE = 'CommonReply';

const idOrNull = (value: Parameters<typeof fromBinary>[0] | null): string | null => (value === null ? null : fromBinary(value));

function resultOf(doc: CommonReplyTicketDoc): CommonReplyTicketResult {
  const messageId = idOrNull(doc.messageId);
  switch (doc.status) {
    case 'PENDING':
      return { status: 'PENDING' };
    case 'PREPARED':
      return { status: 'PREPARED', messageId: messageId as string };
    case 'SKIPPED':
      return { status: 'SKIPPED', code: doc.code as string };
    case 'CANCELLED':
      return { status: 'CANCELLED', messageId };
    case 'SENT':
    case 'FAILED':
    case 'MISSING':
      return { status: doc.status, messageId: messageId as string };
  }
}

function ticketDocOf(ticket: CommonReplyTicket): CommonReplyTicketDoc {
  const result = ticket.result;
  const messageId = 'messageId' in result && result.messageId !== null ? toBinary(result.messageId) : null;
  return { ticketId: toBinary(ticket.ticketId), attachmentIds: ticket.attachmentIds.map(toBinary), status: result.status, messageId, code: result.status === 'SKIPPED' ? result.code : null };
}

function groupOf({ group, sourceTicketId }: Pick<CommonReplyDoc, 'group' | 'sourceTicketId'>): CommonReplyGroup {
  const id = fromBinary(group.id);
  if (group.kind === 'BULLETIN') return { kind: 'BULLETIN', bulletinId: id, ticketId: fromBinary(sourceTicketId) };
  return group.kind === 'RELATED' ? { kind: 'RELATED', ticketId: id } : { kind: 'ESCALATION', escalationId: id };
}

function groupIdOf(group: CommonReplyGroup): string {
  if (group.kind === 'BULLETIN') return group.bulletinId;
  return group.kind === 'RELATED' ? group.ticketId : group.escalationId;
}

const toAggregate = (doc: CommonReplyDoc): CommonReply =>
  CommonReply.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    group: groupOf(doc),
    sourceTicketId: fromBinary(doc.sourceTicketId),
    authorId: fromBinary(doc.authorId),
    body: doc.pii.body,
    bodyFormat: doc.bodyFormat === 'MARKDOWN' ? 'MARKDOWN' : 'PLAIN', // absent before ADR-0087: plain, never migrated
    attachmentIds: doc.attachmentIds.map(fromBinary),
    tickets: doc.tickets.map((ticket) => ({ ticketId: fromBinary(ticket.ticketId), attachmentIds: ticket.attachmentIds.map(fromBinary), result: resultOf(ticket) })),
    status: doc.status,
    sendAt: doc.sendAt,
    requestedAt: doc.requestedAt,
    releasedAt: doc.releasedAt,
    cancelledAt: doc.cancelledAt,
    failedAt: doc.failedAt ?? null,
  });

function toDocument(s: CommonReplySnapshot): Omit<CommonReplyDoc, 'version' | 'tenantId'> {
  return {
    _id: toBinary(s.id),
    productId: toBinary(s.productId),
    ownerTeamId: toBinary(s.ownerTeamId),
    group: { kind: s.group.kind, id: toBinary(groupIdOf(s.group)) },
    sourceTicketId: toBinary(s.sourceTicketId),
    authorId: toBinary(s.authorId),
    attachmentIds: s.attachmentIds.map(toBinary),
    tickets: s.tickets.map(ticketDocOf),
    status: s.status,
    sendAt: s.sendAt,
    requestedAt: s.requestedAt,
    releasedAt: s.releasedAt,
    cancelledAt: s.cancelledAt,
    failedAt: s.failedAt,
    bodyFormat: s.bodyFormat,
    pii: { body: s.body },
  };
}

/** `common_replies` (ADR-0076 §4) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoCommonReplyRepository implements CommonReplyRepository {
  constructor(
    private readonly replies: TenantScopedCollection<CommonReplyDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<CommonReply>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.replies.findOne({ _id: toBinary(canonical) }); // joins the unit of work: it reads what that work wrote
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findHoldingFiles(attachmentIds: readonly string[]): Promise<readonly CommonReply[]> {
    if (attachmentIds.length === 0) return [];
    const ids = attachmentIds.map(toBinary);
    const docs = await this.replies.find({ $or: [{ attachmentIds: { $in: ids } }, { 'tickets.attachmentIds': { $in: ids } }] });
    return docs.map(toAggregate);
  }

  /** The filter repeats the one of the partial index that serves it (`PREPARING`), so the planner can use it. */
  async hasPreparingReplyFor(ticketId: string): Promise<boolean> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return false; // BSON UUIDs would throw on it
    const found = await this.replies.findOne(
      { status: 'PREPARING', tickets: { $elemMatch: { ticketId: toBinary(id), status: { $in: ['PENDING', 'PREPARED'] } } } },
      { projection: { _id: 1 } },
    );
    return found !== null;
  }

  save(reply: CommonReply): Promise<Result<void, ConcurrencyError>> {
    return this.writer.saveAggregate(this.replies, reply, { aggregateType: AGGREGATE_TYPE, document: toDocument(reply.toSnapshot()) });
  }

  /** `$inc` of a counter nothing reads, filtered by RELEASED: its only purpose is the write conflict with the undo (in the claim and the end of a delivery). */
  async touchReleased(id: string): Promise<boolean> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return false;
    const updated = await this.replies.updateOne({ _id: toBinary(canonical), status: 'RELEASED' }, { $inc: { claims: 1 } });
    return updated.matchedCount === 1;
  }
}
