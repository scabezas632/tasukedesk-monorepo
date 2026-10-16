import { DomainError } from '../../shared/kernel/domain-error.js';
import type { Scope } from '../../shared/kernel/actor-ref.js';

// Messages name fields, ids and scopes only: never a label, a key or a hash.

export class ApiKeyNotFoundError extends DomainError {
  readonly code = 'API_KEY_NOT_FOUND';
  constructor(apiKeyId: string) {
    super(`API key ${apiKeyId} does not exist`);
  }
}

export class InvalidApiKeyDataError extends DomainError {
  readonly code = 'INVALID_API_KEY_DATA';
  constructor(readonly field: 'label' | 'scopes' | 'productId' | 'prefix' | 'secretHash' | 'createdBy') {
    super(`Invalid API key data: ${field}`, { problemField: { field } });
  }
}

/** The key authenticated but lacks a scope the route needs: 403 (it is a known caller, not an unauthenticated one). */
export class InsufficientScopeError extends DomainError {
  readonly code = 'INSUFFICIENT_SCOPE';
  constructor(readonly required: readonly Scope[]) {
    super(`This action requires the scope ${required.join(', ')}`);
  }
}
