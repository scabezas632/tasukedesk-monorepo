import type { Model } from 'mongoose';
import type { ActiveAgentAccess, AgentByIdentityQuery } from '../../application/ports/agent-by-identity.query.js';
import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { IdentityAlreadyLinkedError } from '../../domain/identity.errors.js';
import { PLATFORM_ADMIN_GUARD_ID, PlatformAdminGuardSchema } from './agent.schema.js';
import type { AgentDoc, PlatformAdminGuardDoc } from './agent.schema.js';

const memberships = (doc: AgentDoc) => doc.memberships.map((m) => ({ productId: fromBinary(m.productId), role: m.role as ProductRole }));

/** Duplicate key on the identity index (and no other): the provider is safe to report, the subject is not. */
function identityConflict(error: unknown): IdentityAlreadyLinkedError | undefined {
  if (!isDuplicateKey(error)) return undefined;
  const { keyPattern, keyValue } = error as { keyPattern?: Record<string, unknown>; keyValue?: Record<string, unknown> };
  if (keyPattern === undefined || !('identities.provider' in keyPattern)) return undefined;
  const provider = keyValue?.['identities.provider'];
  return new IdentityAlreadyLinkedError(typeof provider === 'string' ? provider : 'unknown');
}

export class MongoAgentRepository implements AgentRepository, AgentByIdentityQuery {
  private readonly guard: Model<PlatformAdminGuardDoc>;

  constructor(
    private readonly model: Model<AgentDoc>,
    private readonly writer: AggregateWriter,
  ) {
    // Same connection as the agents; registered once per connection (several repositories may share it).
    const { db } = model;
    this.guard = (db.models['PlatformAdminGuard'] as Model<PlatformAdminGuardDoc> | undefined) ?? db.model<PlatformAdminGuardDoc>('PlatformAdminGuard', PlatformAdminGuardSchema);
  }

  async lockPlatformAdminSet(): Promise<void> {
    // Joins the ambient transaction. Upsert: the first call creates the sentinel; a concurrent first call is a
    // write conflict like any other, which the driver retries.
    await this.guard.updateOne({ _id: PLATFORM_ADMIN_GUARD_ID }, { $inc: { revision: 1 } }, { upsert: true }).exec();
  }

  async findById(id: string): Promise<Option<Agent>> {
    const doc = await this.model.findById(toBinary(id)).lean<AgentDoc>().exec();
    if (doc === null) return None;
    return Some(Agent.fromSnapshot({ id, version: doc.version, displayName: doc.displayName, email: doc.email, active: doc.active, platformAdmin: doc.platformAdmin, identities: doc.identities, memberships: memberships(doc) }));
  }

  countActivePlatformAdmins(): Promise<number> {
    return this.model.countDocuments({ platformAdmin: true, active: true }).exec(); // joins the ambient transaction
  }

  async findActive(provider: string, subject: string): Promise<Option<ActiveAgentAccess>> {
    const doc = await this.model.findOne({ active: true, identities: { $elemMatch: { provider, subject } } }).lean<AgentDoc>().exec();
    return doc === null ? None : Some({ agentId: fromBinary(doc._id), platformAdmin: doc.platformAdmin, memberships: memberships(doc) });
  }

  async save(agent: Agent): Promise<Result<void, ConcurrencyError | IdentityAlreadyLinkedError>> {
    const s = agent.toSnapshot();
    const document = {
      _id: toBinary(s.id),
      displayName: s.displayName,
      email: s.email,
      active: s.active,
      platformAdmin: s.platformAdmin,
      identities: s.identities.map((i) => ({ provider: i.provider, subject: i.subject })),
      memberships: s.memberships.map((m) => ({ productId: toBinary(m.productId), role: m.role })),
    };
    try {
      // The events stay on the aggregate until the (outermost) commit succeeded.
      return await this.writer.saveAggregate(this.model, agent, { aggregateType: 'Agent', document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what this one means.
      const conflict = identityConflict(error);
      if (conflict === undefined) throw error;
      return Err(conflict);
    }
  }
}
