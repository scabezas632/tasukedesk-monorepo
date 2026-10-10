import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { AgentSession } from '../../domain/agent-session.js';
import type { SessionRevocationReason } from '../../domain/agent-session.js';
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

  async findActiveByAgent(agentId: string): Promise<AgentSession[]> {
    const docs = await this.sessions.find({ agentId: toBinary(agentId), revokedAt: null }); // joins the ambient transaction
    return docs.map(toAggregate);
  }

  async findActiveByProvider(provider: string): Promise<AgentSession[]> {
    const docs = await this.sessions.find({ provider, revokedAt: null }); // joins the ambient transaction
    return docs.map(toAggregate);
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
      purgeAt: new Date(s.absoluteExpiresAt.getTime() + AGENT_SESSION_RETENTION_DAYS * 86_400_000),
    };
    return this.writer.saveAggregate(this.sessions, session, { aggregateType: 'AgentSession', document });
  }
}
