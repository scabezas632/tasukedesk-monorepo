import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { AgentSignIns, IdentitySignIn } from '../../application/ports/agent-sign-ins.js';
import type { LinkedIdentity } from '../../domain/agent.js';
import type { AgentSignInDoc } from './agent-sign-in.schema.js';

/**
 * `AgentSignIns` over `agent_sign_ins`, through the tenant chokepoint (ADR-0030). A sign-in is one upsert that keeps the later instant (`$max`), so two sign-ins
 * noted out of order, or the first two of an identity at once, leave one row with the latest. `forget` joins the unit of work of its caller.
 */
export class MongoAgentSignIns implements AgentSignIns {
  constructor(private readonly rows: TenantScopedCollection<AgentSignInDoc>) {}

  async record(agentId: string, { provider, subject }: LinkedIdentity, at: Date): Promise<void> {
    await this.rows.updateOne({ agentId: toBinary(agentId), provider, subject }, { $max: { lastSignInAt: at } }, { upsert: true });
  }

  async of(agentId: string): Promise<readonly IdentitySignIn[]> {
    const docs = await this.rows.find({ agentId: toBinary(agentId) });
    return docs.map((doc) => ({ provider: doc.provider, subject: doc.subject, at: doc.lastSignInAt }));
  }

  async forget(agentId: string, identities: readonly LinkedIdentity[]): Promise<void> {
    if (identities.length === 0) return;
    await this.rows.deleteMany({ agentId: toBinary(agentId), $or: identities.map(({ provider, subject }) => ({ provider, subject })) });
  }
}
