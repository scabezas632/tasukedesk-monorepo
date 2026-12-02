import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { McpGrant } from '../../domain/mcp-grant.js';
import type { McpGrantRevocationReason } from '../../domain/mcp-grant.js';
import type { McpGrantRepository } from '../../domain/mcp-grant.repository.js';
import type { McpOAuthClientId, McpScope } from '../../domain/mcp-oauth-clients.js';
import type { McpGrantDoc } from './mcp-grant.schema.js';

const toAggregate = (doc: McpGrantDoc): McpGrant =>
  McpGrant.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    agentId: fromBinary(doc.agentId),
    mcpClient: doc.mcpClient as McpOAuthClientId,
    clientId: doc.clientId,
    provider: doc.provider,
    subject: doc.subject,
    scopes: doc.scopes as McpScope[],
    createdAt: doc.createdAt,
    absoluteExpiresAt: doc.absoluteExpiresAt,
    idleExpiresAt: doc.idleExpiresAt,
    tokenHash: doc.tokenHash,
    retiredHashes: doc.retiredHashes,
    rotatedAt: doc.rotatedAt,
    revokedAt: doc.revokedAt,
    revokedReason: doc.revokedReason as McpGrantRevocationReason | null,
  });

/** `McpGrantRepository` behind the tenant chokepoint, aggregate and outbox in one transaction (ADR-0021). */
export class MongoMcpGrantRepository implements McpGrantRepository {
  constructor(
    private readonly grants: TenantScopedCollection<McpGrantDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(grantId: string): Promise<Option<McpGrant>> {
    const doc = await this.grants.findOne({ _id: toBinary(grantId) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByTokenHash(hash: string): Promise<Option<McpGrant>> {
    const doc = await this.grants.findOne({ $or: [{ tokenHash: hash }, { retiredHashes: hash }] });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findUnrevoked(agentId: string, mcpClient: McpOAuthClientId): Promise<Option<McpGrant>> {
    const doc = await this.grants.findOne({ agentId: toBinary(agentId), mcpClient, revokedAt: null });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async listUnrevokedOf(agentId: string): Promise<McpGrant[]> {
    // `$type: 'null'` is the partial filter of the one-unrevoked-per-agent-and-client index, so the query is served by it.
    const docs = await this.grants.find({ agentId: toBinary(agentId), revokedAt: { $type: 'null' } }, { sort: { createdAt: -1 } });
    return docs.map(toAggregate);
  }

  async save(grant: McpGrant): Promise<Result<void, ConcurrencyError>> {
    return this.refusingDuplicates(grant.id, () => this.write(grant));
  }

  async issue(grant: McpGrant, replacing: Option<McpGrant>): Promise<Result<void, ConcurrencyError>> {
    return this.refusingDuplicates(grant.id, () =>
      this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
        if (replacing.isSome()) {
          const revoked = await this.write(replacing.unwrap());
          if (revoked.isErr()) return revoked; // rolls the unit of work back: nothing written
        }
        return this.write(grant);
      }),
    );
  }

  /**
   * Another unrevoked grant of the same agent and client (or the same token hash) was written first (ADR-0103 §3: one per agent and client): reload and decide
   * again. The refused insert aborts the whole unit of work it ran in, which is why a write that can be refused this way is never inside an enclosing one.
   */
  private async refusingDuplicates(id: string, work: () => Promise<Result<void, ConcurrencyError>>): Promise<Result<void, ConcurrencyError>> {
    try {
      return await work();
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'agentId', 'mcpClient') || isDuplicateKeyOn(error, 'tenantId', 'tokenHash')) return Err(new ConcurrencyError('McpGrant', id));
      throw error;
    }
  }

  private write(grant: McpGrant): Promise<Result<void, ConcurrencyError>> {
    const s = grant.toSnapshot();
    const document: Omit<McpGrantDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id),
      agentId: toBinary(s.agentId),
      mcpClient: s.mcpClient,
      clientId: s.clientId,
      provider: s.provider,
      subject: s.subject,
      scopes: [...s.scopes],
      createdAt: s.createdAt,
      absoluteExpiresAt: s.absoluteExpiresAt,
      idleExpiresAt: s.idleExpiresAt,
      tokenHash: s.tokenHash,
      retiredHashes: s.retiredHashes,
      rotatedAt: s.rotatedAt,
      revokedAt: s.revokedAt,
      revokedReason: s.revokedReason,
    };
    return this.writer.saveAggregate(this.grants, grant, { aggregateType: 'McpGrant', document });
  }

  async revokeUnrevoked(match: { readonly mcpClient: McpOAuthClientId } | { readonly provider: string }, reason: McpGrantRevocationReason, ctx: DomainContext): Promise<Result<number, ConcurrencyError>> {
    const unrevoked = { ...match, revokedAt: null };
    return this.writer.atomically(async (): Promise<Result<number, ConcurrencyError>> => {
      const docs = await this.grants.find(unrevoked, { projection: { _id: 1, agentId: 1, mcpClient: 1 } });
      if (docs.length === 0) return Ok(0);
      const { matchedCount } = await this.grants.updateMany({ ...unrevoked, _id: { $in: docs.map((doc) => doc._id) } }, { $set: { revokedAt: ctx.now, revokedReason: reason }, $inc: { version: 1 } });
      if (matchedCount !== docs.length) return Err(new ConcurrencyError('McpGrant', 'bulk revocation'));
      await this.writer.record(docs.map((doc) => McpGrant.revocationEvent({ grantId: fromBinary(doc._id), agentId: fromBinary(doc.agentId), mcpClient: doc.mcpClient as McpOAuthClientId }, reason, ctx)));
      return Ok(docs.length);
    });
  }
}
