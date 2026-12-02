import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import { PersonalAccessTokenNotFoundError } from '../domain/personal-access-token.errors.js';
import type { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';
import type { PersonalAccessTokenRepository } from '../domain/personal-access-token.repository.js';
import type { PersonalAccessTokenPolicy } from './personal-access-token.policy.js';

export interface RevokePersonalAccessTokenCommand {
  readonly actor: ActorRef;
  readonly personalAccessTokenId: string;
  readonly correlationId?: string;
}

export type RevokePersonalAccessTokenError = InsufficientRoleError | PersonalAccessTokenNotAllowedError | PersonalAccessTokenNotFoundError | ConcurrencyError;

/**
 * Revokes one token, idempotently and audited: the id is the caller's text (it arrives in a path), so any spelling of a valid id finds the token, a value that is not an id
 * never reaches the store (BSON UUIDs would throw on it) and the error never repeats it. `mayRevoke` says whose token the actor may revoke: a token of another agent is
 * "not found" to an agent, so the answer is no oracle for the ids of other people's tokens.
 */
async function revoke(
  tokens: PersonalAccessTokenRepository,
  unitOfWork: UnitOfWork,
  contexts: DomainContextFactory,
  command: RevokePersonalAccessTokenCommand,
  mayRevoke: (ownerAgentId: string) => boolean,
): Promise<Result<void, RevokePersonalAccessTokenError>> {
  const id = canonicalUuid(command.personalAccessTokenId);
  if (id === undefined) return Err(new PersonalAccessTokenNotFoundError('unknown'));
  const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
  return unitOfWork.run(async (): Promise<Result<void, RevokePersonalAccessTokenError>> => {
    const found = await tokens.findById(id);
    if (found.isNone()) return Err(new PersonalAccessTokenNotFoundError(id));
    const token = found.unwrap();
    if (!mayRevoke(token.agentId)) return Err(new PersonalAccessTokenNotFoundError(id));
    if (token.isRevoked()) return Ok(undefined); // already revoked: nothing to write, nothing to audit
    const done = token.revoke(ctx);
    if (done.isErr()) return done;
    return tokens.save(token);
  });
}

/** ADR-0131 §4: an agent revokes its own token, from the panel only. It works with the switch off. */
export class RevokeMyPersonalAccessToken {
  constructor(
    private readonly tokens: PersonalAccessTokenRepository,
    private readonly policy: PersonalAccessTokenPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RevokePersonalAccessTokenCommand): Promise<Result<void, RevokePersonalAccessTokenError>> {
    const allowed = this.policy.ownTokens(command.actor);
    if (allowed.isErr()) return allowed;
    const own = canonicalUuid(allowed.unwrap().agentId) ?? allowed.unwrap().agentId;
    return revoke(this.tokens, this.unitOfWork, this.contexts, command, (owner) => owner === own);
  }
}

/** ADR-0131 §4: the administrator of the organization revokes the token of any agent. The policy runs first, so "not found" is no oracle for outsiders. */
export class RevokePersonalAccessToken {
  constructor(
    private readonly tokens: PersonalAccessTokenRepository,
    private readonly policy: PersonalAccessTokenPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RevokePersonalAccessTokenCommand): Promise<Result<void, RevokePersonalAccessTokenError>> {
    const allowed = this.policy.administer(command.actor);
    if (allowed.isErr()) return allowed;
    return revoke(this.tokens, this.unitOfWork, this.contexts, command, () => true);
  }
}
