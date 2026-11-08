import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError } from '../domain/identity.errors.js';
import { admitAgentIdentity } from './admit-agent-identity.js';
import type { AgentAdmission } from './admit-agent-identity.js';

/** Who a bridge token signed in: the agent, and the provider and subject the grant keeps (ADR-0103 §3). The subject is opaque: never logged. */
export interface BridgeAgentIdentity {
  readonly agentId: string;
  readonly provider: string;
  readonly subject: string;
}

export interface IdentifyBridgeAgentCommand {
  /** The organization of the authorization in progress (the transaction names it), never inferred from the token. */
  readonly tenantId: TenantId;
  /** A token of one of the organization's enabled bridge providers, as the product handed it to the panel callback. Never logged, never recorded. */
  readonly subjectToken: string;
}

export type IdentifyBridgeAgentError = AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError;

/**
 * ADR-0103 §2 steps 2-3 for the product-users bridge («El puente funciona igual, con su propio callback»): admits the agent exactly like the opening of a panel
 * session (the same verifier, only the organization's ENABLED bridge providers, the budget of the verified identity, an ACTIVE agent that holds the identity),
 * but opens NO session and issues no token: the caller binds the identity to the MCP authorization. The token stays spent (single use). Invitations and setup
 * codes have no part here: a bridge sign-in never carries one.
 */
export class IdentifyBridgeAgent {
  constructor(private readonly admission: AgentAdmission) {}

  async execute(command: IdentifyBridgeAgentCommand): Promise<Result<BridgeAgentIdentity, IdentifyBridgeAgentError>> {
    const admitted = await admitAgentIdentity(this.admission, command.tenantId, command.subjectToken);
    if (admitted.isErr()) return admitted;
    const { agentId, provider, subject } = admitted.unwrap();
    return Ok({ agentId, provider, subject });
  }
}
