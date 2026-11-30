import type { InternalSenderDirectory } from '../../ticketing/application/ports/internal-sender.directory.js';
import type { Option } from '../../shared/kernel/result.js';
import type { LinearAgentActor, LinearAgentDirectory } from '../application/ports/linear-ticket-writer.js';

/**
 * Implements `LinearAgentDirectory` (ADR-0124 §3) over the identity context's lookup of an agent by address (the one an agent's e-mail in a customer thread
 * goes through, ADR-0048 §4): the ACTIVE agent of the organization with that normalized address, as the actor its own requests carry, roles and teams from
 * Tasuke (golden rule 9); nobody for an unknown or ambiguous address. The address only reaches the query.
 */
export class IdentityLinearAgentDirectory implements LinearAgentDirectory {
  constructor(private readonly agents: InternalSenderDirectory) {}

  activeAgentByEmail(email: string): Promise<Option<LinearAgentActor>> {
    return this.agents.activeAgentByEmail(email);
  }
}
