import { isPersonalAccessTokenActor, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InsufficientRoleError } from '../domain/identity.errors.js';
import { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';

export type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

/**
 * Pure (golden rule 9, ADR-0131 §4, §5): who may manage personal access tokens, decided from the actor the guard produced. Two rules apply to every operation: a request that
 * came through a personal access token never manages tokens (a leaked token cannot make another, nor list or revoke them: the panel does that), and only an agent holds
 * tokens. The marker is checked before the role, so a token is told what it cannot do, not what it lacks.
 */
export class PersonalAccessTokenPolicy {
  /** The agent's own tokens: any agent that signed in through the panel. */
  ownTokens(actor: ActorRef): Result<AgentActor, InsufficientRoleError | PersonalAccessTokenNotAllowedError> {
    if (isPersonalAccessTokenActor(actor)) return Err(new PersonalAccessTokenNotAllowedError());
    return actor.type === 'AGENT' ? Ok(actor) : Err(new InsufficientRoleError('AGENT'));
  }

  /** Everyone's tokens: the administrator of the organization (ADR-0017). */
  administer(actor: ActorRef): Result<AgentActor, InsufficientRoleError | PersonalAccessTokenNotAllowedError> {
    if (isPersonalAccessTokenActor(actor)) return Err(new PersonalAccessTokenNotAllowedError());
    return actor.type === 'AGENT' && isTenantAdmin(actor) ? Ok(actor) : Err(new InsufficientRoleError('TENANT_ADMIN'));
  }
}
