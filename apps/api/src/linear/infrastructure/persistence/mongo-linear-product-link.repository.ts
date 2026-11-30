import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { LINEAR_COMMENT_MODES, LINEAR_PRODUCT_LINK_AGGREGATE, LinearProductLink } from '../../domain/linear-product-link.js';
import type { LinearCommentMode, LinearProductLinkSnapshot } from '../../domain/linear-product-link.js';
import { LINEAR_PRODUCT_LINKS_MAX } from '../../domain/linear-product-link.repository.js';
import type { LinearProductLinkRepository } from '../../domain/linear-product-link.repository.js';
import { LINEAR_PRODUCT_LINK_INDEX_KEY } from './linear-product-link.schema.js';
import type { LinearProductLinkDoc } from './linear-product-link.schema.js';

function commentModeOf(doc: LinearProductLinkDoc): LinearCommentMode {
  if (!(LINEAR_COMMENT_MODES as readonly string[]).includes(doc.commentMode)) throw new Error(`The stored Linear link ${fromBinary(doc._id)} is corrupt: a comment mode the model does not have`);
  return doc.commentMode as LinearCommentMode;
}

const toAggregate = (doc: LinearProductLinkDoc): LinearProductLink =>
  LinearProductLink.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    settings: {
      workspaceId: doc.workspaceId,
      team: { id: doc.team.id, name: doc.team.name, key: doc.team.key },
      project: doc.project === null ? null : { id: doc.project.id, name: doc.project.name },
      commentMode: commentModeOf(doc),
      content: { publicMessages: doc.publicMessages, internalNotes: doc.internalNotes },
      statusesFromLinear: doc.statusesFromLinear.map((row) => ({ linearStateId: row.linearStateId, statusId: fromBinary(row.statusId) })),
      statusesToLinear: doc.statusesToLinear.map((row) => ({ statusId: fromBinary(row.statusId), linearStateId: row.linearStateId })),
    },
    linkedAt: doc.linkedAt,
    linkedBy: doc.linkedBy === null ? null : fromBinary(doc.linkedBy),
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy === null ? null : fromBinary(doc.updatedBy),
  });

const toDocument = (s: LinearProductLinkSnapshot): Omit<LinearProductLinkDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  productId: toBinary(s.productId),
  workspaceId: s.settings.workspaceId,
  team: { ...s.settings.team },
  project: s.settings.project === null ? null : { ...s.settings.project },
  commentMode: s.settings.commentMode,
  publicMessages: s.settings.content.publicMessages,
  internalNotes: s.settings.content.internalNotes,
  statusesFromLinear: s.settings.statusesFromLinear.map((row) => ({ linearStateId: row.linearStateId, statusId: toBinary(row.statusId) })),
  statusesToLinear: s.settings.statusesToLinear.map((row) => ({ statusId: toBinary(row.statusId), linearStateId: row.linearStateId })),
  linkedAt: s.linkedAt,
  linkedBy: s.linkedBy === null ? null : toBinary(s.linkedBy),
  updatedAt: s.updatedAt,
  updatedBy: s.updatedBy === null ? null : toBinary(s.updatedBy),
});

/**
 * `linear_product_links` (ADR-0124 §1) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique index on the organization and the product keeps one link per product. A delete is conditional on the version too, and writes the
 * unlinking event in the same transaction.
 */
export class MongoLinearProductLinkRepository implements LinearProductLinkRepository {
  constructor(
    private readonly links: TenantScopedCollection<LinearProductLinkDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<LinearProductLink>> {
    // A value that is no id never reaches a store of BSON UUIDs (the conversion would throw): no link.
    const id = canonicalUuid(productId);
    if (id === undefined) return None;
    const doc = await this.links.findOne({ productId: toBinary(id) }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async list(): Promise<readonly LinearProductLink[]> {
    const docs = await this.links.find({}, { sort: { productId: 1 }, limit: LINEAR_PRODUCT_LINKS_MAX });
    return docs.map(toAggregate);
  }

  async save(link: LinearProductLink): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.links, link, { aggregateType: LINEAR_PRODUCT_LINK_AGGREGATE, document: toDocument(link.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, ...(Object.keys(LINEAR_PRODUCT_LINK_INDEX_KEY) as [string, ...string[]]))) return Err(new ConcurrencyError(LINEAR_PRODUCT_LINK_AGGREGATE, link.id));
      throw error;
    }
  }

  async delete(link: LinearProductLink): Promise<Result<void, ConcurrencyError>> {
    // A programming error, not an outcome: a delete without `unlink()` would leave no `linear.product-unlinked` behind.
    if (!link.unlinking) throw new Error(`The Linear link ${link.id} is deleted without its unlinking event: call unlink() first`);
    const events = link.peekEvents();
    const deleted = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.links.deleteOne({ _id: toBinary(link.id), version: link.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(LINEAR_PRODUCT_LINK_AGGREGATE, link.id));
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (deleted.isOk()) link.acknowledgeEvents(events);
    return deleted;
  }
}
