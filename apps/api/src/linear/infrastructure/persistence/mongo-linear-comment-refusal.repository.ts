import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isLinearId } from '../../domain/linear-ids.js';
import { isStoredRefusalIds, LINEAR_COMMENT_REFUSAL_AGGREGATE, LINEAR_COMMENT_REFUSAL_REASONS, LINEAR_COMMENT_REFUSAL_STATUSES, LinearCommentRefusal } from '../../domain/linear-comment-refusal.js';
import type { LinearCommentRefusalSnapshot } from '../../domain/linear-comment-refusal.js';
import type { LinearCommentRefusalRepository } from '../../domain/linear-comment-refusal.repository.js';
import { LINEAR_COMMENT_REFUSAL_COMMENT_INDEX_KEY, LINEAR_COMMENT_REFUSAL_NOTICE_INDEX_KEY } from './linear-comment-refusal.schema.js';
import type { LinearCommentRefusalDoc } from './linear-comment-refusal.schema.js';

const corrupt = (doc: LinearCommentRefusalDoc, what: string): Error => new Error(`The stored Linear comment refusal ${fromBinary(doc._id)} is corrupt: ${what}`);

/** A stored value of a closed set the model does not have: the document is corrupt, never acted on. */
function oneOf<T extends string>(doc: LinearCommentRefusalDoc, value: string, allowed: readonly T[], what: string): T {
  if (!(allowed as readonly string[]).includes(value)) throw corrupt(doc, `a ${what} the model does not have`);
  return value as T;
}

const toAggregate = (doc: LinearCommentRefusalDoc): LinearCommentRefusal => {
  if (!isStoredRefusalIds(doc.linearCommentId, doc.noticeCommentId)) throw corrupt(doc, 'comment ids that are not as a refusal keeps them');
  const status = oneOf(doc, doc.status, LINEAR_COMMENT_REFUSAL_STATUSES, 'status');
  if (status === 'POSTED' && !(doc.postedAt instanceof Date)) throw corrupt(doc, 'a posted notice without its time');
  return LinearCommentRefusal.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    ticketId: fromBinary(doc.ticketId),
    productId: fromBinary(doc.productId),
    linearIssueId: doc.linearIssueId,
    linearCommentId: doc.linearCommentId,
    noticeCommentId: doc.noticeCommentId,
    reason: oneOf(doc, doc.reason, LINEAR_COMMENT_REFUSAL_REASONS, 'reason'),
    status,
    refusedAt: doc.refusedAt,
    postedAt: doc.postedAt,
  });
};

const toDocument = (s: LinearCommentRefusalSnapshot): Omit<LinearCommentRefusalDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  ticketId: toBinary(s.ticketId),
  productId: toBinary(s.productId),
  linearIssueId: s.linearIssueId,
  linearCommentId: s.linearCommentId,
  noticeCommentId: s.noticeCommentId,
  reason: s.reason,
  status: s.status,
  refusedAt: s.refusedAt,
  postedAt: s.postedAt,
});

const keysOf = (key: Readonly<Record<string, 1>>): [string, ...string[]] => Object.keys(key) as [string, ...string[]];

/**
 * `linear_comment_refusals` (ADR-0124 §3) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique indexes on the organization and the refused comment, and on the organization and the notice, keep one refusal each.
 */
export class MongoLinearCommentRefusalRepository implements LinearCommentRefusalRepository {
  constructor(
    private readonly refusals: TenantScopedCollection<LinearCommentRefusalDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentRefusal>> {
    return this.findOneBy('linearCommentId', linearCommentId);
  }

  findByNotice(noticeCommentId: string): Promise<Option<LinearCommentRefusal>> {
    return this.findOneBy('noticeCommentId', noticeCommentId);
  }

  /** One field per lookup, each served by its unique index: one document or none, never a choice between two. */
  private async findOneBy(field: 'linearCommentId' | 'noticeCommentId', value: string): Promise<Option<LinearCommentRefusal>> {
    if (!isLinearId(value)) return None;
    const doc = await this.refusals.findOne({ [field]: value.toLowerCase() }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async noticesOfTicket(ticketId: string): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    const docs = await this.refusals.find({ ticketId: toBinary(id) });
    return docs.map(({ noticeCommentId }) => noticeCommentId);
  }

  async forgetTicket(ticketId: string): Promise<void> {
    const id = canonicalUuid(ticketId);
    if (id !== undefined) await this.refusals.deleteMany({ ticketId: toBinary(id) });
  }

  async save(refusal: LinearCommentRefusal): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.refusals, refusal, { aggregateType: LINEAR_COMMENT_REFUSAL_AGGREGATE, document: toDocument(refusal.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...keysOf(LINEAR_COMMENT_REFUSAL_COMMENT_INDEX_KEY)) || isDuplicateKeyOn(error, ...keysOf(LINEAR_COMMENT_REFUSAL_NOTICE_INDEX_KEY))) {
        return Err(new ConcurrencyError(LINEAR_COMMENT_REFUSAL_AGGREGATE, refusal.id));
      }
      throw error;
    }
  }
}
