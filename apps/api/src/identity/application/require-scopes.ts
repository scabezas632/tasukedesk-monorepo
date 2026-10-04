import type { ActorRef, Scope } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InsufficientScopeError } from '../domain/api-key.errors.js';

/**
 * Pure: a SERVICE actor holds EVERY required scope; anything else (an agent, a customer, the system) holds none, so
 * it is denied unless nothing is required. The guard enforces it for `@RequireScopes`; a use case that serves services
 * asks the same question, because authorization lives there (golden rule 9).
 */
export function requireScopes(actor: ActorRef, required: readonly Scope[]): Result<void, InsufficientScopeError> {
  const held = actor.type === 'SERVICE' ? actor.scopes : [];
  return required.every((scope) => held.includes(scope)) ? Ok(undefined) : Err(new InsufficientScopeError(required));
}
