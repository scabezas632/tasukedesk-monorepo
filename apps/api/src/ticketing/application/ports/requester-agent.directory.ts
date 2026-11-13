import type { Option } from '../../../shared/kernel/result.js';
import type { RequesterClaims } from './contact.directory.js';

/**
 * Asked of the identity context (ADR-0110 §2): an agent of the organization as the requester of an internal request, by the address Tasuke Desk keeps for them
 * (the one their identity provider verified, or the administrator registered) and their display name. PERSONAL DATA: it only reaches the contacts context,
 * which finds or creates the contact of that address (ADR-0032). `None` for an agent the organization does not have, an inactive one, or one without an address.
 */
export interface RequesterAgentDirectory {
  requesterOf(agentId: string): Promise<Option<RequesterClaims>>;
}
