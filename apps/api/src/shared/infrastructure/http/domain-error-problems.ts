import { ConcurrencyError } from '../../kernel/domain-error.js';
import type { DomainError } from '../../kernel/domain-error.js';
import { ApiKeyNotFoundError, InsufficientScopeError, InvalidApiKeyDataError } from '../../../identity/domain/api-key.errors.js';
import {
  AgentNotFoundError,
  AuthenticationFailedError,
  AuthenticationNotConfiguredError,
  IdentityAlreadyLinkedError,
  IdentityNotLinkedError,
  IdentityProviderUnavailableError,
  InsufficientRoleError,
  InvalidAgentDataError,
  LastPlatformAdminError,
  MembershipAlreadyExistsError,
  MembershipNotFoundError,
  SelfAdministrationNotAllowedError,
  TokenExchangeDisabledError,
} from '../../../identity/domain/identity.errors.js';

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

/**
 * DomainError class to HTTP status and stable English title (ADR-0014). Add one row per error class;
 * `domain-error-problems.spec.ts` fails when a DomainError subclass has no row.
 */
export const DOMAIN_ERROR_PROBLEMS = [
  [ConcurrencyError, 409, 'Concurrent modification'],
  [AgentNotFoundError, 404, 'Agent not found'],
  [InvalidAgentDataError, 422, 'Invalid agent data'],
  [IdentityAlreadyLinkedError, 409, 'Identity already linked'],
  [IdentityNotLinkedError, 404, 'Identity not linked'],
  [MembershipAlreadyExistsError, 409, 'Membership already exists'],
  [MembershipNotFoundError, 404, 'Membership not found'],
  [InsufficientRoleError, 403, 'Insufficient role'],
  [SelfAdministrationNotAllowedError, 403, 'Self administration not allowed'],
  [LastPlatformAdminError, 409, 'Last platform admin'],
  [AuthenticationFailedError, 401, 'Authentication failed'],
  [TokenExchangeDisabledError, 404, 'Token exchange disabled'],
  [IdentityProviderUnavailableError, 503, 'Identity provider unavailable'],
  [AuthenticationNotConfiguredError, 500, 'Authentication not configured'],
  [ApiKeyNotFoundError, 404, 'API key not found'],
  [InvalidApiKeyDataError, 422, 'Invalid API key data'],
  [InsufficientScopeError, 403, 'Insufficient scope'],
] as const satisfies ReadonlyArray<readonly [DomainErrorClass, number, string]>;

export function problemRowFor(error: DomainError): { status: number; title: string } | undefined {
  const row = DOMAIN_ERROR_PROBLEMS.find(([errorClass]) => error instanceof errorClass);
  return row === undefined ? undefined : { status: row[1], title: row[2] };
}
