import type { KnowledgeMembership, ProductMembership } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** What authentication needs of an agent: ids, roles and the tenant admin mark. No name, no e-mail. */
export interface ActiveAgentAccess {
  readonly agentId: string;
  readonly tenantAdmin: boolean;
  readonly memberships: readonly ProductMembership[];
  /** ADR-0170 §9: the roles in Dojo; absent: none. */
  readonly knowledgeMemberships?: readonly KnowledgeMembership[];
  /** ADR-0173 §9: the role Publicador; absent: not held. */
  readonly bulletinPublisher?: boolean;
  /** ADR-0191 §2: the permission «Responsable de privacidad»; absent: not held. */
  readonly privacyOfficer?: boolean;
}

/** Read port for the guards of slice 4b: who is the ACTIVE agent behind an external identity? */
export interface AgentByIdentityQuery {
  findActive(provider: string, subject: string): Promise<Option<ActiveAgentAccess>>;
}
