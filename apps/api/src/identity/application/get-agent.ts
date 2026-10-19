import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AgentNotFoundError } from '../domain/identity.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { AgentAdministrationPolicy } from './agent-administration.policy.js';
import type { AgentInvitationStore } from './ports/agent-invitations.js';
import { withInvitations } from './ports/agent.reader.js';
import type { AdministeredAgentRow, AgentReader } from './ports/agent.reader.js';

export interface GetAgentQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly agentId: string;
}

export type GetAgentError = InsufficientRoleError | AgentNotFoundError;

/**
 * One agent (`AgentRow`) as the caller may read it (ADR-0017, ADR-0036): any agent for a TENANT_ADMIN; for a PRODUCT_ADMIN only one that holds a role in a product they
 * administer, and then only its roles there. Any other agent is a 404, the same as one that does not exist, so the answer is no oracle for the agents of other products. The
 * policy runs first, so "not found" is no oracle for outsiders either; the id is the caller's text, so any spelling of a valid id finds the agent, a value that is not an id
 * never reaches the store, and the error never repeats what was typed. Its live invitation, if any, is read with it (ADR-0069 §11).
 */
export class GetAgent {
  constructor(
    private readonly reader: AgentReader,
    private readonly policy: AgentAdministrationPolicy,
    private readonly invitations: Pick<AgentInvitationStore, 'expiriesOf'>,
    private readonly clock: Clock,
  ) {}

  async execute(query: GetAgentQuery): Promise<Result<AdministeredAgentRow, GetAgentError>> {
    const scope = this.policy.readScope(query.actor);
    if (scope.isErr()) return scope;
    const readable = scope.unwrap();
    const id = canonicalUuid(query.agentId);
    const found = id === undefined ? undefined : await this.reader.findById(id);
    if (found?.isSome() !== true || !readable.sees(found.unwrap())) return Err(new AgentNotFoundError(id ?? 'unknown'));
    const row = readable.view(found.unwrap());
    const [agent] = withInvitations([row], await this.invitations.expiriesOf([row.id], this.clock.now()));
    return agent === undefined ? Err(new AgentNotFoundError(row.id)) : Ok(agent);
  }
}
