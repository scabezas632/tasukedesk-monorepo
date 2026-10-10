import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityProviderNotFoundError } from '../domain/identity-provider.errors.js';

/**
 * The provider of the organization an administration request names by its id. The id is the caller's text (a path): any spelling of a valid id finds it, a value that is not
 * an id never reaches the store and is never repeated, and a deleted provider is gone for everybody: all three are "not found".
 */
export async function loadIdentityProvider(providers: Pick<AgentIdentityProviderRepository, 'findById'>, rawId: string): Promise<Result<AgentIdentityProvider, IdentityProviderNotFoundError>> {
  const id = canonicalUuid(rawId);
  if (id === undefined) return Err(new IdentityProviderNotFoundError());
  const found = await providers.findById(id);
  if (found.isNone() || found.unwrap().isDeleted()) return Err(new IdentityProviderNotFoundError());
  return Ok(found.unwrap());
}
