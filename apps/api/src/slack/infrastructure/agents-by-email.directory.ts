import type { AgentDoc } from '../../identity/infrastructure/persistence/agent.schema.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActiveAgentsByEmail } from '../application/ports/slack-users.js';

/**
 * `ActiveAgentsByEmail` over the agents of the organization in context (the `{ tenantId, email }` index): the active agent with this e-mail, stored
 * lowercase by the identity context. Two agents with the same e-mail map nobody. Reads the id only; the e-mail is never logged.
 */
export class TenantAgentsByEmail implements ActiveAgentsByEmail {
  constructor(private readonly agents: TenantScopedCollection<AgentDoc>) {}

  async activeAgentIdByEmail(email: string): Promise<string | undefined> {
    const found = await this.agents.find({ email, active: true }, { projection: { _id: 1 }, limit: 2 });
    const [only] = found;
    return found.length === 1 && only !== undefined ? fromBinary(only._id) : undefined;
  }
}
