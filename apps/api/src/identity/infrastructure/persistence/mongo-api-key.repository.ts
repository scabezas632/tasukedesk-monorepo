import type { Model } from 'mongoose';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Scope } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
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
    private readonly model: Model<ApiKeyDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<ApiKey>> {
    const doc = await this.model.findById(toBinary(id)).lean<ApiKeyDoc>().exec();
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByPrefix(prefix: string): Promise<Option<ApiKey>> {
    const doc = await this.model.findOne({ prefix }).lean<ApiKeyDoc>().exec();
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(key: ApiKey): Promise<Result<void, ConcurrencyError>> {
    const s = key.toSnapshot();
    // `lastUsedAt` is left out on purpose: the schema defaults it to null on insert and it has its own conditional write,
    // so a save never overwrites it with a stale read.
    const document: Omit<ApiKeyDoc, 'version'> = {
      _id: toBinary(s.id), productId: toBinary(s.productId), label: s.label, scopes: s.scopes, prefix: s.prefix, secretHash: s.secretHash,
      createdBy: toBinary(s.createdBy), createdAt: s.createdAt, revokedAt: s.revokedAt,
    };
    return this.writer.saveAggregate(this.model, key, { aggregateType: 'ApiKey', document });
  }

  async touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void> {
    await this.model.updateOne({ _id: toBinary(id), $or: [{ lastUsedAt: null }, { lastUsedAt: { $lte: olderThan } }] }, { $set: { lastUsedAt: at } }).exec();
  }
}
