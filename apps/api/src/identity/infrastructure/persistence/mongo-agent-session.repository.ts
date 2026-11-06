import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { AgentSession } from '../../domain/agent-session.js';
import type { SessionRevocationReason } from '../../domain/agent-session.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { AgentSessionRepository } from '../../domain/agent-session.repository.js';
import { AGENT_SESSION_RETENTION_DAYS } from './agent-session.schema.js';
import type { AgentSessionDoc } from './agent-session.schema.js';

const toAggregate = (doc: AgentSessionDoc): AgentSession =>
  AgentSession.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    agentId: fromBinary(doc.agentId),
    provider: doc.provider,
    subject: doc.subject,
    createdAt: doc.createdAt,
    absoluteExpiresAt: doc.absoluteExpiresAt,
    idleExpiresAt: doc.idleExpiresAt,
    tokenHash: doc.tokenHash,
    retiredHashes: doc.retiredHashes,
    rotatedAt: doc.rotatedAt,
    revokedAt: doc.revokedAt,
    revokedReason: doc.revokedReason as SessionRevocationReason | null,
    // Absent on sessions opened before ADR-0102 and on those without a usable picture.
    ...(doc.pictureUrl === undefined || doc.pictureUrl === null ? {} : { pictureUrl: doc.pictureUrl }),
  });

export class MongoAgentSessionRepository implements AgentSessionRepository {
  constructor(
    private readonly sessions: TenantScopedCollection<AgentSessionDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByTokenHash(hash: string): Promise<Option<AgentSession>> {
    const doc = await this.sessions.findOne({ $or: [{ tokenHash: hash }, { retiredHashes: hash }] });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findById(id: string): Promise<Option<AgentSession>> {
    const doc = await this.sessions.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findActiveByAgent(agentId: string): Promise<AgentSession[]> {
    const docs = await this.sessions.find({ agentId: toBinary(agentId), revokedAt: null }); // joins the ambient transaction
    return docs.map(toAggregate);
  }

  async revokeOpenByProvider(provider: string, reason: SessionRevocationReason, ctx: DomainContext): Promise<Result<number, ConcurrencyError>> {
    const now = ctx.now;
    const open = { provider, revokedAt: null, absoluteExpiresAt: { $gt: now }, idleExpiresAt: { $gt: now } };
    return this.writer.atomically(async (): Promise<Result<number, ConcurrencyError>> => {
      // One read of the ids (for the events) and one write, both in the unit of work: a refresh that commits in between is a write conflict, and the work runs again.
      const docs = await this.sessions.find(open, { projection: { _id: 1, agentId: 1 } });
      if (docs.length === 0) return Ok(0);
      const { matchedCount } = await this.sessions.updateMany({ ...open, _id: { $in: docs.map((doc) => doc._id) } }, { $set: { revokedAt: now, revokedReason: reason }, $inc: { version: 1 } });
      // F36: a session that changed in between without a conflict was not revoked by this write; an event for it would be a lie. The `Err` aborts the unit of work.
      if (matchedCount !== docs.length) return Err(new ConcurrencyError('AgentSession', `opened through ${provider}`));
      await this.writer.record(docs.map((doc) => AgentSession.revocationEvent({ sessionId: fromBinary(doc._id), agentId: fromBinary(doc.agentId) }, reason, ctx)));
      return Ok(docs.length);
    });
  }

  save(session: AgentSession): Promise<Result<void, ConcurrencyError>> {
    const s = session.toSnapshot();
    const document: Omit<AgentSessionDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id),
      agentId: toBinary(s.agentId),
      provider: s.provider,
      subject: s.subject,
      createdAt: s.createdAt,
      absoluteExpiresAt: s.absoluteExpiresAt,
      idleExpiresAt: s.idleExpiresAt,
      tokenHash: s.tokenHash,
      retiredHashes: s.retiredHashes,
      rotatedAt: s.rotatedAt,
      revokedAt: s.revokedAt,
      revokedReason: s.revokedReason,
      ...(s.pictureUrl === undefined ? {} : { pictureUrl: s.pictureUrl }),
      purgeAt: new Date(s.absoluteExpiresAt.getTime() + AGENT_SESSION_RETENTION_DAYS * 86_400_000),
    };
    return this.writer.saveAggregate(this.sessions, session, { aggregateType: 'AgentSession', document });
  }
}
