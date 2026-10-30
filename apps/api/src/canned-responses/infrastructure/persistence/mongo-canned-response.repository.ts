import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { CannedResponseNameTakenError } from '../../domain/canned-response.errors.js';
import { CannedResponse, cannedResponseTitleKey } from '../../domain/canned-response.js';
import type { CannedResponseOwner, CannedResponseSnapshot } from '../../domain/canned-response.js';
import type { CannedResponseNames, CannedResponseOwnerKey, CannedResponseRepository } from '../../domain/canned-response.repository.js';
import { SHORTCUT_INDEX_KEY, TITLE_INDEX_KEY } from './canned-response.schema.js';
import type { CannedResponseDoc } from './canned-response.schema.js';

const AGGREGATE_TYPE = 'CannedResponse';

const ownerIdOf = (productId: string, owner: CannedResponseOwner): string => {
  switch (owner.scope) {
    case 'PRODUCT':
      return productId;
    case 'TEAM':
      return owner.teamId;
    case 'PERSONAL':
      return owner.agentId;
  }
};

const ownerOf = (doc: CannedResponseDoc): CannedResponseOwner => {
  switch (doc.scope) {
    case 'PRODUCT':
      return { scope: 'PRODUCT' };
    case 'TEAM':
      return { scope: 'TEAM', teamId: fromBinary(doc.ownerId) };
    case 'PERSONAL':
      return { scope: 'PERSONAL', agentId: fromBinary(doc.ownerId) };
  }
};

const toAggregate = (doc: CannedResponseDoc): CannedResponse =>
  CannedResponse.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    productId: fromBinary(doc.productId),
    owner: ownerOf(doc),
    usage: doc.usage,
    title: doc.title,
    shortcut: doc.shortcut,
    topicIds: doc.topicIds.map(fromBinary),
    text: doc.text,
    attachments: doc.attachments.map((file) => ({ id: fromBinary(file.id), size: file.size })),
    status: doc.status,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });

function toDocument(s: CannedResponseSnapshot): Omit<CannedResponseDoc, 'version' | 'tenantId'> {
  return {
    _id: toBinary(s.id),
    productId: toBinary(s.productId),
    scope: s.owner.scope,
    ownerId: toBinary(ownerIdOf(s.productId, s.owner)),
    usage: s.usage,
    title: s.title,
    titleKey: cannedResponseTitleKey(s.title),
    shortcut: s.shortcut,
    topicIds: s.topicIds.map(toBinary),
    text: s.text,
    textFormat: 'MARKDOWN',
    attachments: s.attachments.map((file) => ({ id: toBinary(file.id), size: file.size })),
    status: s.status,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

const ownerFilter = (key: CannedResponseOwnerKey): Record<string, unknown> => ({ productId: toBinary(key.productId), scope: key.owner.scope, ownerId: toBinary(ownerIdOf(key.productId, key.owner)) });

/** Which unique index a duplicate key names: only this repository knows that a title or a shortcut is taken (errors-and-results, rule 9). */
function takenName(error: unknown): 'title' | 'shortcut' | undefined {
  if (isDuplicateKeyOn(error, ...(Object.keys(TITLE_INDEX_KEY) as [string, ...string[]]))) return 'title';
  if (isDuplicateKeyOn(error, ...(Object.keys(SHORTCUT_INDEX_KEY) as [string, ...string[]]))) return 'shortcut';
  return undefined;
}

/** `canned_responses` (ADR-0080) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoCannedResponseRepository implements CannedResponseRepository {
  constructor(
    private readonly replies: TenantScopedCollection<CannedResponseDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<CannedResponse>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.replies.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(reply: CannedResponse): Promise<Result<void, ConcurrencyError | CannedResponseNameTakenError>> {
    if (reply.isDeleted) return this.remove(reply);
    try {
      return await this.writer.saveAggregate(this.replies, reply, { aggregateType: AGGREGATE_TYPE, document: toDocument(reply.toSnapshot()) });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id; the transaction is aborted, so nothing was written.
      const taken = takenName(error);
      if (taken !== undefined) return Err(new CannedResponseNameTakenError(taken));
      throw error;
    }
  }

  countByOwner(key: CannedResponseOwnerKey): Promise<number> {
    return this.replies.countDocuments(ownerFilter(key));
  }

  async findNameConflict(key: CannedResponseOwnerKey, names: CannedResponseNames): Promise<Option<'title' | 'shortcut'>> {
    const exceptId = names.exceptId === undefined ? undefined : canonicalUuid(names.exceptId);
    const base = { ...ownerFilter(key), status: 'ACTIVE', ...(exceptId === undefined ? {} : { _id: { $ne: toBinary(exceptId) } }) };
    if ((await this.replies.countDocuments({ ...base, titleKey: names.titleKey })) > 0) return Some('title');
    if (names.shortcut !== null && (await this.replies.countDocuments({ ...base, shortcut: names.shortcut })) > 0) return Some('shortcut');
    return None;
  }

  async listByOwners(productId: string, owners: readonly CannedResponseOwner[], options: { readonly includeArchived: boolean }): Promise<CannedResponse[]> {
    const product = canonicalUuid(productId);
    if (product === undefined || owners.length === 0) return [];
    // One branch per owner, each served by the owner index (tenant, product, scope, owner).
    const anyOwner = owners.map((owner) => ({ scope: owner.scope, ownerId: toBinary(ownerIdOf(product, owner)) }));
    const docs = await this.replies.find({ productId: toBinary(product), $or: anyOwner, ...(options.includeArchived ? {} : { status: 'ACTIVE' }) });
    return docs.map(toAggregate);
  }

  /** The definitive delete (ADR-0080 §8): the record goes, conditional on the version it was loaded with, and its event is written in the same transaction. */
  private async remove(reply: CannedResponse): Promise<Result<void, ConcurrencyError>> {
    const events = reply.peekEvents();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.replies.deleteOne({ _id: toBinary(reply.id), version: reply.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(AGGREGATE_TYPE, reply.id));
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) reply.acknowledgeEvents(events);
    return outcome;
  }
}
