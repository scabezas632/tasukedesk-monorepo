import type { DirectoryWriter } from '../../../shared/infrastructure/directory/global-directory.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { PersonalAccessToken } from '../../domain/personal-access-token.js';
import type { PersonalAccessTokenRepository } from '../../domain/personal-access-token.repository.js';
import type { PersonalAccessTokenDoc } from './personal-access-token.schema.js';

const toAggregate = (doc: PersonalAccessTokenDoc): PersonalAccessToken =>
  PersonalAccessToken.fromSnapshot({
    id: fromBinary(doc._id), version: doc.version, agentId: fromBinary(doc.agentId), name: doc.name, prefix: doc.prefix, secretHash: doc.secretHash,
    createdAt: doc.createdAt, expiresAt: doc.expiresAt ?? null, lastUsedAt: doc.lastUsedAt ?? null, revokedAt: doc.revokedAt ?? null,
  });

export class MongoPersonalAccessTokenRepository implements PersonalAccessTokenRepository {
  constructor(
    private readonly tokens: TenantScopedCollection<PersonalAccessTokenDoc>,
    private readonly writer: AggregateWriter,
    /** The global directory (ADR-0030 §3): the tenant of a token by the hash of its secret, so the guard finds it before any tenant is known. */
    private readonly directory: Pick<DirectoryWriter, 'recordPersonalAccessToken'>,
  ) {}

  async findById(id: string): Promise<Option<PersonalAccessToken>> {
    const doc = await this.tokens.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByPrefix(prefix: string): Promise<Option<PersonalAccessToken>> {
    const doc = await this.tokens.findOne({ prefix });
    return doc === null ? None : Some(toAggregate(doc));
  }

  save(token: PersonalAccessToken): Promise<Result<void, ConcurrencyError>> {
    const s = token.toSnapshot();
    // `lastUsedAt` is left out on purpose: the schema defaults it to null on insert and it has its own conditional write,
    // so a save never overwrites it with a stale read.
    const document: Omit<PersonalAccessTokenDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id), agentId: toBinary(s.agentId), name: s.name, prefix: s.prefix, secretHash: s.secretHash, createdAt: s.createdAt, expiresAt: s.expiresAt, revokedAt: s.revokedAt,
    };
    const isNew = token.version === 0;
    // A new token and its directory entry in one unit of work; the hash never changes, so later saves (a revocation) leave the entry as it is.
    return this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const saved = await this.writer.saveAggregate(this.tokens, token, { aggregateType: 'PersonalAccessToken', document });
      if (saved.isErr() || !isNew) return saved;
      await this.directory.recordPersonalAccessToken({ personalAccessTokenId: s.id, secretHash: s.secretHash });
      return Ok(undefined);
    });
  }

  async countActiveOfAgent(agentId: string, now: Date): Promise<number> {
    const agent = canonicalUuid(agentId);
    if (agent === undefined) return 0;
    return this.tokens.driver.countDocuments({ agentId: toBinary(agent), revokedAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] });
  }

  async findUnrevokedOfAgent(agentId: string): Promise<PersonalAccessToken[]> {
    const agent = canonicalUuid(agentId);
    if (agent === undefined) return [];
    // The model, not the driver: this runs inside the deactivation's transaction, and what it reads joins it.
    const docs = await this.tokens.find({ agentId: toBinary(agent), revokedAt: null });
    return docs.map(toAggregate);
  }

  async touchLastUsed(id: string, at: Date, olderThan: Date): Promise<void> {
    await this.tokens.updateOne({ _id: toBinary(id), $or: [{ lastUsedAt: null }, { lastUsedAt: { $lte: olderThan } }] }, { $set: { lastUsedAt: at } });
  }
}
