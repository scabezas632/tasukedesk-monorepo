import { createParamDecorator, Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { TENANT_RESOLVER } from '../../../shared/infrastructure/directory/directory.tokens.js';
import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import { ActorRefAssembler } from '../../application/actor-ref.assembler.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { AuthenticatePersonalAccessToken } from '../../application/authenticate-personal-access-token.js';
import type { AgentTokenVerifier } from '../../application/ports/agent-tokens.js';
import type { PersonalAccessTokenSecrets } from '../../application/ports/personal-access-token-secrets.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { AuthenticationFailedError, AuthenticationNotConfiguredError, TenantSuspendedError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import { AGENT_REPOSITORY, AGENT_TOKENS } from '../../identity.tokens.js';
import { PERSONAL_ACCESS_TOKEN_SECRETS } from '../../personal-access-token.tokens.js';
import { AGENT_TOKEN_SIGNING_KEY_VARIABLE } from '../config/agent-auth.config.js';

/** Where the guard leaves the `ActorRef` on the request (the framework request object is not typed here). */
export const AGENT_ACTOR_KEY = 'tasukeActor';
/** ADR-0102 §4: the panel session the token names (`sid`), if any. An opaque id the profile routes ask about; it grants nothing. */
export const AGENT_SESSION_ID_KEY = 'tasukeSessionId';

interface AuthenticatedRequest {
  /** Node joins repeated request headers with ", " (only `set-cookie` is ever an array), so a value is a string. */
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  [AGENT_ACTOR_KEY]?: AgentActorRef;
  [AGENT_SESSION_ID_KEY]?: string;
}

/** RFC 9110 requires every 401 to challenge; RFC 6750: a request without credentials gets the bare scheme. */
const BEARER_CHALLENGE = { 'WWW-Authenticate': 'Bearer' } as const;

/** ADR-0131 §2: a Bearer value that starts with this is a personal access token; every other one is a Tasuke access token (a JWT). */
const PERSONAL_ACCESS_TOKEN_SCHEME = 'tsp_';

/** RFC 6750 `b64token`: a JWT is base64url segments joined by dots. */
const BEARER = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/i;

/**
 * Authenticates a Tasuke agent access token (golden rules 3, 9, 10). It verifies the token (EdDSA, issuer `tasuke`,
 * audience `tasuke-api`: customer tokens and external provider tokens fail here), resolves the tenant it names (`tid`) through the
 * global directory (ADR-0030 §3) and stamps it, then loads the agent IN THAT TENANT on EVERY request: roles, memberships and activity come from Tasuke, never from the token, so a deactivation or a role
 * change applies at once. It only authenticates: authorization stays in the use case policies.
 *
 * An agent of a suspended organization (F17, Q4) is told so: 403 `TENANT_SUSPENDED`. Every authentication failure is the same 401 problem (with a `Bearer` challenge); the reason goes to the log as a
 * constant code, never the token or the `Authorization` header.
 *
 * ADR-0131: a Bearer value that starts with `tsp_` is a personal access token, not a JWT. It is refused when the request carries an `Origin` header (a token in a browser is a leaked
 * token, as for API keys), its tenant is stamped from the global directory by the hash of its secret BEFORE it is looked up (ADR-0030 §3), and then the use case makes the agent's
 * actor (never an administrator, with the token marker) and the request carries no session id. The JWT path is untouched. A deployment without the signing key is not the
 * caller's failure: it answers a generic 500 and logs the missing variable, so nobody hunts for a bad credential.
 */
@Injectable() // Nest builds a guard named in `@UseGuards` itself, in the module of the controller: the module imports IdentityModule
export class AgentAuthGuard implements CanActivate {
  private readonly logger = new Logger(AgentAuthGuard.name);
  private notConfiguredLogged = false;

  constructor(
    /** `undefined`: no signing key is configured, so no token can be valid. */
    @Inject(AGENT_TOKENS) private readonly tokens: AgentTokenVerifier | undefined,
    @Inject(AGENT_REPOSITORY) private readonly agents: AgentRepository,
    @Inject(ActorRefAssembler) private readonly assembler: ActorRefAssembler,
    @Inject(TENANT_RESOLVER) private readonly tenants: Pick<TenantResolver, 'stampFromAgentToken' | 'stampFromPersonalAccessToken'>,
    @Inject(AuthenticatePersonalAccessToken) private readonly authenticatePersonalAccessToken: AuthenticatePersonalAccessToken,
    @Inject(PERSONAL_ACCESS_TOKEN_SECRETS) private readonly personalAccessTokenSecrets: Pick<PersonalAccessTokenSecrets, 'parse'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const presented = bearerOf(request.headers['authorization']);
    // A personal access token needs no signing key, so a deployment without one still serves it.
    if (presented?.startsWith(PERSONAL_ACCESS_TOKEN_SCHEME) === true) return this.authenticateToken(request, presented);
    if (this.tokens === undefined) {
      // Once per process: the problem is the deployment's, not the request's, and the 500 filter already logs each request.
      if (!this.notConfiguredLogged) {
        this.notConfiguredLogged = true;
        this.logger.error(`agent_auth_not_configured variable=${AGENT_TOKEN_SIGNING_KEY_VARIABLE}`);
      }
      throw new DomainProblemException(new AuthenticationNotConfiguredError(AGENT_TOKEN_SIGNING_KEY_VARIABLE));
    }
    const token = presented;
    if (token === undefined) return this.reject('MISSING_CREDENTIALS');

    const verified = await this.tokens.verify(token);
    if (verified.isErr()) return this.reject(verified.unwrapErr().reason);
    const { agentId, tenantId, sessionId } = verified.unwrap();
    // ADR-0030 §3, Q5: the token names the tenant it was issued in (`tid`). The request is stamped with it, if the directory still holds it, BEFORE the agent
    // is read, so the agent is loaded in that tenant only: an agent of another tenant is not found there. `tid` grants nothing (golden rule 9).
    const stamped = await this.tenants.stampFromAgentToken(tenantId);
    if (stamped.kind === 'UNKNOWN') return this.reject('UNKNOWN_TENANT');
    if (stamped.kind === 'SUSPENDED') {
      // F17, Q4: the token proves who the agent is, so the agent learns why: 403, no challenge (a new token would not help), and nothing of the tenant is read.
      this.logger.warn('agent_auth_refused reason=TENANT_SUSPENDED');
      throw new DomainProblemException(new TenantSuspendedError());
    }
    const agent = await this.agents.findById(agentId);
    const actor = agent.isSome() ? await this.assembler.forAgent(agent.unwrap(), tenantId) : undefined;
    if (actor === undefined || actor.isNone()) return this.reject('AGENT_UNAVAILABLE'); // unknown and inactive look alike
    request[AGENT_ACTOR_KEY] = actor.unwrap();
    if (sessionId !== undefined) request[AGENT_SESSION_ID_KEY] = sessionId;
    return true;
  }

  /** ADR-0131: the personal access token path. Every failure is the generic 401 with a constant reason; nothing of the header or the token is logged. */
  private async authenticateToken(request: AuthenticatedRequest, presented: string): Promise<true> {
    if (request.headers['origin'] !== undefined) return this.reject('BROWSER_ORIGIN');
    const parsed = this.personalAccessTokenSecrets.parse(presented);
    if (parsed === undefined) return this.reject('MALFORMED_TOKEN');
    // ADR-0030 §3: the directory knows the tenant of a token by the hash of its secret; it is stamped before the token is looked up in it. Unknown and suspended organizations are the
    // same 401 here, as for API keys: the directory entry is all the caller proved, and nothing of the organization is read.
    const tenant = await this.tenants.stampFromPersonalAccessToken(parsed.secretHash);
    if (tenant.isNone()) return this.reject('UNKNOWN_KEY');
    const authenticated = await this.authenticatePersonalAccessToken.execute(presented, tenant.unwrap());
    if (authenticated.isErr()) return this.reject(authenticated.unwrapErr().reason);
    request[AGENT_ACTOR_KEY] = authenticated.unwrap();
    return true;
  }

  private reject(reason: AuthenticationFailureReason): never {
    this.logger.warn(`agent_auth_failed reason=${reason}`);
    throw new DomainProblemException(new AuthenticationFailedError(reason), BEARER_CHALLENGE);
  }
}

const bearerOf = (header: string | string[] | undefined): string | undefined => (typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined);

/** The agent actor `AgentAuthGuard` left on the request, if it ran: for a guard that chooses between mechanisms (it composes the guards, it never authenticates by itself). */
export const agentActorOf = (request: unknown): AgentActorRef | undefined => (request as AuthenticatedRequest)[AGENT_ACTOR_KEY];

/** The panel session the agent's token names (`sid`), or `undefined` for a token without one (issued before the claim, or by the exchange). Routes with `AgentAuthGuard` only. */
export const CurrentSessionId = createParamDecorator((_: unknown, context: ExecutionContext): string | undefined => context.switchToHttp().getRequest<AuthenticatedRequest>()[AGENT_SESSION_ID_KEY]);

/** The authenticated agent's `ActorRef`. Only valid on routes protected by `AgentAuthGuard`. */
export const CurrentActor = createParamDecorator((_: unknown, context: ExecutionContext): AgentActorRef => {
  const actor = context.switchToHttp().getRequest<AuthenticatedRequest>()[AGENT_ACTOR_KEY];
  if (actor === undefined) throw new Error('CurrentActor used on a route without AgentAuthGuard');
  return actor;
});
