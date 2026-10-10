import { createParamDecorator, Inject, Injectable, Logger, SetMetadata } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { TENANT_RESOLVER } from '../../../shared/infrastructure/directory/directory.tokens.js';
import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { Scope } from '../../../shared/kernel/actor-ref.js';
import { AuthenticateApiKey } from '../../application/authenticate-api-key.js';
import type { ServiceActorRef } from '../../application/authenticate-api-key.js';
import { requireScopes } from '../../application/require-scopes.js';
import type { ApiKeySecrets } from '../../application/ports/api-key-secrets.js';
import { API_KEY_SECRETS } from '../../api-key.tokens.js';
import { AuthenticationFailedError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import { API_KEY_HEADER } from './api-key.header.js';

/** Where the guard leaves the SERVICE `ActorRef` on the request (the framework request object is not typed here). */
export const SERVICE_ACTOR_KEY = 'tasukeService';
const REQUIRED_SCOPES = 'tasuke:required-scopes';
/** RFC 9110 requires every 401 to carry a challenge; there is no registered scheme for a header key. */
const API_KEY_CHALLENGE = { 'WWW-Authenticate': 'ApiKey' } as const;

interface ServiceRequest {
  /** Node joins repeated request headers with ", " (only `set-cookie` is ever an array), so a value is a string. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  [SERVICE_ACTOR_KEY]?: ServiceActorRef;
}

/**
 * Authenticates a service API key (golden rules 3 and 10): the key goes in `X-API-Key` only (never `Authorization`, so
 * an agent or customer token can never be mistaken for it, nor the other way round), and a request that carries an
 * `Origin` header is refused even with a valid key, because browsers send it and a key in a browser is a leaked key.
 * It authenticates and enforces `@RequireScopes`; what the service may do with a resource stays in the use cases. The tenant is the key's, from the
 * global directory (ADR-0030 §3).
 *
 * Every authentication failure is the same 401 problem; the reason goes to the log as a constant code. Neither the
 * key, its hash nor the header is ever logged.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly logger = new Logger(ApiKeyGuard.name);

  constructor(
    @Inject(AuthenticateApiKey) private readonly authenticate: AuthenticateApiKey,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TENANT_RESOLVER) private readonly tenants: Pick<TenantResolver, 'stampFromApiKey'>,
    @Inject(API_KEY_SECRETS) private readonly secrets: Pick<ApiKeySecrets, 'parse'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ServiceRequest>();
    if (request.headers['origin'] !== undefined) return this.reject('BROWSER_ORIGIN');
    const presented = request.headers[API_KEY_HEADER.toLowerCase()];
    if (presented === undefined) return this.reject('MISSING_CREDENTIALS'); // a repeated header arrives merged ("a, b"): not shaped like a key, so MALFORMED_TOKEN below

    // ADR-0030 §3: the global directory knows the tenant of a key by the hash of its secret; it is stamped before the key is looked up in it. A value
    // that is not shaped like a key is never looked up, and a key the directory does not know is the same 401 as any other.
    const parsed = this.secrets.parse(presented);
    if (parsed === undefined) return this.reject('MALFORMED_TOKEN');
    const tenant = await this.tenants.stampFromApiKey(parsed.secretHash);
    if (tenant.isNone()) return this.reject('UNKNOWN_KEY');
    const authenticated = await this.authenticate.execute(presented, tenant.unwrap());
    if (authenticated.isErr()) return this.reject(authenticated.unwrapErr().reason);
    const actor = authenticated.unwrap();
    request[SERVICE_ACTOR_KEY] = actor;

    const required = this.reflector.getAllAndOverride<readonly Scope[] | undefined>(REQUIRED_SCOPES, [context.getHandler(), context.getClass()]) ?? [];
    const allowed = requireScopes(actor, required);
    if (allowed.isErr()) {
      this.logger.warn(`api_key_scope_denied apiKeyId=${actor.apiKeyId}`);
      throw new DomainProblemException(allowed.unwrapErr());
    }
    return true;
  }

  private reject(reason: AuthenticationFailureReason): never {
    this.logger.warn(`api_key_auth_failed reason=${reason}`);
    throw new DomainProblemException(new AuthenticationFailedError(reason), API_KEY_CHALLENGE);
  }
}

/** The SERVICE actor `ApiKeyGuard` left on the request, if it ran: for a guard that chooses between mechanisms (it composes the guards, it never authenticates by itself). */
export const serviceActorOf = (request: unknown): ServiceActorRef | undefined => (request as ServiceRequest)[SERVICE_ACTOR_KEY];

/** The scopes a route needs: the key must hold ALL of them (403 `INSUFFICIENT_SCOPE` otherwise). Works with `ApiKeyGuard`. */
export const RequireScopes = (...scopes: readonly Scope[]): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_SCOPES, scopes);

/** The authenticated service's `ActorRef`. Only valid on routes protected by `ApiKeyGuard`. */
export const CurrentService = createParamDecorator((_: unknown, context: ExecutionContext): ServiceActorRef => {
  const actor = context.switchToHttp().getRequest<ServiceRequest>()[SERVICE_ACTOR_KEY];
  if (actor === undefined) throw new Error('CurrentService used on a route without ApiKeyGuard');
  return actor;
});
