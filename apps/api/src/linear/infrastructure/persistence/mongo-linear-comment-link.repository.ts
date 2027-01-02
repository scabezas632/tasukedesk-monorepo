import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isLinearId } from '../../domain/linear-ids.js';
import { isStoredLinearCommentId, LINEAR_COMMENT_LINK_AGGREGATE, LINEAR_COMMENT_LINK_STATUSES, LINEAR_COMMENT_ORIGINS, LINEAR_COMMENT_VISIBILITIES, LinearCommentLink } from '../../domain/linear-comment-link.js';
import type { LinearCommentLinkSnapshot } from '../../domain/linear-comment-link.js';
import type { LinearCommentLinkRepository, PostedLinearComment } from '../../domain/linear-comment-link.repository.js';
import { LINEAR_COMMENT_LINK_COMMENT_INDEX_KEY, LINEAR_COMMENT_LINK_MESSAGE_INDEX_KEY } from './linear-comment-link.schema.js';
import type { LinearCommentLinkDoc } from './linear-comment-link.schema.js';

/** A stored value of a closed set the model does not have: the document is corrupt, never acted on. */
function oneOf<T extends string>(doc: LinearCommentLinkDoc, value: string, allowed: readonly T[], what: string): T {
  if (!(allowed as readonly string[]).includes(value)) throw new Error(`The stored Linear comment link ${fromBinary(doc._id)} is corrupt: a ${what} the model does not have`);
  return value as T;
}

/**
 * A pair the model could never have written (a posted one without its time; a comment id that is no lowercase UUID v4 for a message Tasuke posted, or no
 * lowercase Linear id for a comment imported from Linear) is corrupt, never acted on.
 */
function checked(doc: LinearCommentLinkDoc): LinearCommentLinkDoc {
  const corrupt = (what: string) => new Error(`The stored Linear comment link ${fromBinary(doc._id)} is corrupt: ${what}`);
  const origin = oneOf(doc, doc.origin, LINEAR_COMMENT_ORIGINS, 'origin');
  if (!isStoredLinearCommentId(doc.linearCommentId, origin)) throw corrupt(origin === 'TASUKE' ? 'a comment id that is no UUID v4' : 'a comment id that is no Linear id');
  if (doc.status === 'POSTED' && !(doc.postedAt instanceof Date)) throw corrupt('a posted comment without its time');
  return doc;
}

const toAggregate = (stored: LinearCommentLinkDoc): LinearCommentLink => {
  const doc = checked(stored);
  return LinearCommentLink.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    ticketId: fromBinary(doc.ticketId),
    productId: fromBinary(doc.productId),
    messageId: fromBinary(doc.messageId),
    visibility: oneOf(doc, doc.visibility, LINEAR_COMMENT_VISIBILITIES, 'visibility'),
    origin: oneOf(doc, doc.origin, LINEAR_COMMENT_ORIGINS, 'origin'),
    linearIssueId: doc.linearIssueId,
    linearCommentId: doc.linearCommentId,
    status: oneOf(doc, doc.status, LINEAR_COMMENT_LINK_STATUSES, 'status'),
    reservedAt: doc.reservedAt,
    postedAt: doc.postedAt,
  });
};

const toDocument = (s: LinearCommentLinkSnapshot): Omit<LinearCommentLinkDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  ticketId: toBinary(s.ticketId),
  productId: toBinary(s.productId),
  messageId: toBinary(s.messageId),
  visibility: s.visibility,
  origin: s.origin,
  linearIssueId: s.linearIssueId,
  linearCommentId: s.linearCommentId,
  status: s.status,
  reservedAt: s.reservedAt,
  postedAt: s.postedAt,
});

const keysOf = (key: Readonly<Record<string, 1>>): [string, ...string[]] => Object.keys(key) as [string, ...string[]];

/**
 * `linear_comment_links` (ADR-0124 §4, §5) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique indexes on the organization and the message, and on the organization and the comment, keep one pair each, so two runs that reserve at
 * once leave one reservation.
 */
export class MongoLinearCommentLinkRepository implements LinearCommentLinkRepository {
  constructor(
    private readonly links: TenantScopedCollection<LinearCommentLinkDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByMessage(messageId: string): Promise<Option<LinearCommentLink>> {
    // A value that is no id never reaches a store of BSON UUIDs (the conversion would throw): no link.
    const id = canonicalUuid(messageId);
    if (id === undefined) return None;
    const doc = await this.links.findOne({ messageId: toBinary(id) }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentLink>> {
    if (!isLinearId(linearCommentId)) return None;
    const doc = await this.links.findOne({ linearCommentId: linearCommentId.toLowerCase() }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async postedOfTicket(ticketId: string): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    const docs = await this.links.find({ ticketId: toBinary(id), origin: 'TASUKE' });
    return docs.map(({ linearCommentId }) => linearCommentId);
  }

  async ofMessages(messageIds: readonly string[]): Promise<readonly PostedLinearComment[]> {
    const ids = messageIds.flatMap((messageId) => canonicalUuid(messageId) ?? []);
    if (ids.length === 0) return [];
    const docs = await this.links.find({ messageId: { $in: ids.map(toBinary) }, origin: 'TASUKE' });
    return docs.map(({ ticketId, linearIssueId, linearCommentId }) => ({ ticketId: fromBinary(ticketId), linearIssueId, linearCommentId }));
  }

  async forgetTicket(ticketId: string): Promise<void> {
    const id = canonicalUuid(ticketId);
    if (id !== undefined) await this.links.deleteMany({ ticketId: toBinary(id) });
  }

  async forgetComments(linearCommentIds: readonly string[]): Promise<void> {
    await this.links.deleteMany({ linearCommentId: { $in: linearCommentIds.map((id) => id.toLowerCase()) } });
  }

  async save(link: LinearCommentLink): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.links, link, { aggregateType: LINEAR_COMMENT_LINK_AGGREGATE, document: toDocument(link.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...keysOf(LINEAR_COMMENT_LINK_MESSAGE_INDEX_KEY)) || isDuplicateKeyOn(error, ...keysOf(LINEAR_COMMENT_LINK_COMMENT_INDEX_KEY))) {
        return Err(new ConcurrencyError(LINEAR_COMMENT_LINK_AGGREGATE, link.id));
      }
      throw error;
    }
  }
}
