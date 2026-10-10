import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Scope } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { ApiKey } from '../../domain/api-key.js';
import type { ApiKeyRepository } from '../../domain/api-key.repository.js';
import type { ApiKeyDoc } from './api-key.schema.js';

const toAggregate = (doc: ApiKeyDoc): ApiKey =>
  ApiKey.fromSnapshot({
    id: fromBinary(doc._id), version: doc.version, productId: fromBinary(doc.productId), label: doc.label, scopes: doc.scopes as Scope[],
    prefix: doc.prefix, secretHash: doc.secretHash, createdBy: fromBinary(doc.createdBy), createdAt: doc.createdAt, lastUsedAt: doc.lastUsedAt ?? null, revokedAt: doc.revokedAt,
  });

export class MongoApiKeyRepository implements ApiKeyRepository {
  constructor(
    private readonly keys: TenantScopedCollection<ApiKeyDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3): the tenant of a key by the hash of its secret, so the guard finds it before any tenant is known. */
    private readonly directory: Pick<DirectoryWriter, 'recordApiKey'>,
  ) {}

  async findById(id: string): Promise<Option<ApiKey>> {
    const doc = await this.keys.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByPrefix(prefix: string): Promise<Option<ApiKey>> {
    const doc = await this.keys.findOne({ prefix });
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(key: ApiKey): Promise<Result<void, ConcurrencyError>> {
    const s = key.toSnapshot();
    // `lastUsedAt` is left out on purpose: the schema defaults it to null on insert and it has its own conditional write,
    // so a save never overwrites it with a stale read.
    const document: Omit<ApiKeyDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id), productId: toBinary(s.productId), label: s.label, scopes: s.scopes, prefix: s.prefix, secretHash: s.secretHash,
      createdBy: toBinary(s.createdBy), createdAt: s.createdAt, revokedAt: s.revokedAt,
    };
    const isNew = key.version === 0;
    // A new key and its directory entry in one unit of work; the hash never changes, so later saves (a revocation) leave the entry as it is.
    return this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const saved = await this.writer.saveAggregate(this.keys, key, { aggregateType: 'ApiKey', document });
      if (saved.isErr() || !isNew) return saved;
      await this.directory.recordApiKey({ apiKeyId: s.id, secretHash: s.secretHash });
      return Ok(undefined);
    });
  }

  async touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void> {
    await this.keys.updateOne({ _id: toBinary(id), $or: [{ lastUsedAt: null }, { lastUsedAt: { $lte: olderThan } }] }, { $set: { lastUsedAt: at } });
  }
}
