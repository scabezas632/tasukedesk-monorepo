import { createParamDecorator, Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { AuthenticationFailedError } from '../../../identity/domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../../identity/domain/identity.errors.js';
import { TENANT_RESOLVER } from '../../../shared/infrastructure/directory/directory.tokens.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import { AuthenticateMonitoringKey } from '../../application/authenticate-monitoring-key.js';
import type { MonitoringActorRef } from '../../application/authenticate-monitoring-key.js';
import type { MonitoringKeySecrets } from '../../application/ports/monitoring-key-secrets.js';
import { MONITORING_KEY_SECRETS } from '../../bulletins.tokens.js';
import { MONITORING_KEY_HEADER } from './monitoring-key.header.js';

/** Where the guard leaves the actor on the request. The prefix is the one `ActorTenantInterceptor` looks for. */
const MONITORING_ACTOR_KEY = 'tasukeMonitoring';
/** RFC 9110 requires every 401 to carry a challenge; there is no registered scheme for a header key. */
const CHALLENGE = { 'WWW-Authenticate': 'MonitoringKey' } as const;

interface MonitoringRequest {
  /** Node joins repeated request headers with ", ", so a value is a string. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  [MONITORING_ACTOR_KEY]?: MonitoringActorRef;
}

/**
 * Authenticates a monitoring tool by its key (ADR-0173 §6), as `ApiKeyGuard` does with an API key: in its own header only, and never with an `Origin`, because a browser sends it
 * and a key in a browser is a leaked key. The organization is the key's, from the global directory (ADR-0030 §3).
 *
 * Every failure is the same 401; its reason goes to the log as a constant code. Neither the key, its hash nor the header is ever logged.
 */
@Injectable()
export class MonitoringKeyGuard implements CanActivate {
  private readonly logger = new Logger(MonitoringKeyGuard.name);

  constructor(
    @Inject(AuthenticateMonitoringKey) private readonly authenticate: AuthenticateMonitoringKey,
    @Inject(TENANT_RESOLVER) private readonly tenants: Pick<TenantResolver, 'stampFromMonitoringKey'>,
    @Inject(MONITORING_KEY_SECRETS) private readonly secrets: Pick<MonitoringKeySecrets, 'parse'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<MonitoringRequest>();
    if (request.headers['origin'] !== undefined) return this.reject('BROWSER_ORIGIN');
    const presented = request.headers[MONITORING_KEY_HEADER.toLowerCase()];
    if (presented === undefined) return this.reject('MISSING_CREDENTIALS');
    const parsed = this.secrets.parse(presented);
    if (parsed === undefined) return this.reject('MALFORMED_TOKEN'); // a repeated header arrives merged («a, b») and is not shaped like a key either
    const tenant = await this.tenants.stampFromMonitoringKey(parsed.secretHash);
    if (tenant.isNone()) return this.reject('UNKNOWN_KEY');
    const authenticated = await this.authenticate.execute(presented, tenant.unwrap());
    if (authenticated.isErr()) return this.reject(authenticated.unwrapErr().reason);
    request[MONITORING_ACTOR_KEY] = authenticated.unwrap();
    return true;
  }

  private reject(reason: AuthenticationFailureReason): never {
    this.logger.warn(`monitoring_key_auth_failed reason=${reason}`);
    throw new DomainProblemException(new AuthenticationFailedError(reason), CHALLENGE);
  }
}

/** The actor `MonitoringKeyGuard` left on the request. */
export function monitoringActorOf(request: unknown): MonitoringActorRef {
  const actor = (request as MonitoringRequest)[MONITORING_ACTOR_KEY];
  if (actor === undefined) throw new Error('The monitoring actor was asked for on a route without MonitoringKeyGuard');
  return actor;
}

/** The authenticated tool's `ActorRef`. Only valid on a route protected by `MonitoringKeyGuard`. */
export const CurrentMonitoring = createParamDecorator((_: unknown, context: ExecutionContext): MonitoringActorRef => monitoringActorOf(context.switchToHttp().getRequest<unknown>()));
