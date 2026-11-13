import type { AgentRepository } from '../../identity/domain/agent.repository.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { RequesterClaims } from '../application/ports/contact.directory.js';
import type { RequesterAgentDirectory } from '../application/ports/requester-agent.directory.js';

/**
 * Implements the ticketing port `RequesterAgentDirectory` (ADR-0110 §2) over identity's agents: the address Tasuke Desk keeps for an ACTIVE agent (from a provider
 * that verified it, or registered by the administrator) and their display name. PERSONAL DATA, handed only to the contacts context; never logged.
 *
 * It lives here and not in identity because the change that added it could only touch ticketing; like `TicketAgentDirectory`, its natural home is
 * `identity/infrastructure`, bound in the identity module.
 */
export class IdentityRequesterAgentDirectory implements RequesterAgentDirectory {
  constructor(private readonly agents: AgentRepository) {}

  async requesterOf(agentId: string): Promise<Option<RequesterClaims>> {
    const id = canonicalUuid(agentId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const found = await this.agents.findById(id);
    if (found.isNone()) return None;
    const { email, active, displayName } = found.unwrap().toSnapshot();
    return active && email !== null ? Some({ email, displayName }) : None;
  }
}
