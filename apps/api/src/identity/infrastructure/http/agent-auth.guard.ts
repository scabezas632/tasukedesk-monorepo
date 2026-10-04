import { createParamDecorator, Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { ActorRefAssembler } from '../../application/actor-ref.assembler.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import type { AgentTokenVerifier } from '../../application/ports/agent-tokens.js';
import type { AgentRepository } from '../../domain/agent.repository.js';
import { AuthenticationFailedError } from '../../domain/identity.errors.js';
import { AGENT_REPOSITORY, AGENT_TOKENS } from '../../identity.tokens.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';

/** Where the guard leaves the `ActorRef` on the request (the framework request object is not typed here). */
const ACTOR_KEY = 'tasukeActor';

interface AuthenticatedRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  [ACTOR_KEY]?: AgentActorRef;
}

/** RFC 6750 `b64token`: a JWT is base64url segments joined by dots. */
const BEARER = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/i;

/**
 * Authenticates a Tasuke agent access token (golden rules 3, 9, 10). It verifies the token (EdDSA, issuer `tasuke`,
 * audience `tasuke-api`: customer tokens and external provider tokens fail here), then loads the agent on EVERY
 * request: roles, memberships and activity come from Tasuke, never from the token, so a deactivation or a role
 * change applies at once. It only authenticates: authorization stays in the use case policies.
 *
 * Every failure is the same 401 problem; the reason goes to the log as a constant code, never the token or the
 * `Authorization` header.
 */
@Injectable() // Nest builds a guard named in `@UseGuards` itself, in the module of the controller: the module imports IdentityModule
export class AgentAuthGuard implements CanActivate {
  private readonly logger = new Logger(AgentAuthGuard.name);

  constructor(
    /** `undefined`: no signing key is configured, so no token can be valid. */
    @Inject(AGENT_TOKENS) private readonly tokens: AgentTokenVerifier | undefined,
    @Inject(AGENT_REPOSITORY) private readonly agents: AgentRepository,
    @Inject(ActorRefAssembler) private readonly assembler: ActorRefAssembler,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers['authorization'];
    const token = typeof header === 'string' ? BEARER.exec(header)?.[1] : undefined;
    if (token === undefined) return this.reject('MISSING_CREDENTIALS');
    if (this.tokens === undefined) return this.reject('INVALID_TOKEN');

    const verified = await this.tokens.verify(token);
    if (verified.isErr()) return this.reject(verified.unwrapErr().reason);
    const agent = await this.agents.findById(verified.unwrap());
    const actor = agent.isSome() ? await this.assembler.forAgent(agent.unwrap()) : undefined;
    if (actor === undefined || actor.isNone()) return this.reject('AGENT_UNAVAILABLE'); // unknown and inactive look alike
    request[ACTOR_KEY] = actor.unwrap();
    return true;
  }

  private reject(reason: AuthenticationFailureReason): never {
    this.logger.warn(`agent_auth_failed reason=${reason}`);
    throw new DomainProblemException(new AuthenticationFailedError(reason));
  }
}

/** The authenticated agent's `ActorRef`. Only valid on routes protected by `AgentAuthGuard`. */
export const CurrentActor = createParamDecorator((_: unknown, context: ExecutionContext): AgentActorRef => {
  const actor = context.switchToHttp().getRequest<AuthenticatedRequest>()[ACTOR_KEY];
  if (actor === undefined) throw new Error('CurrentActor used on a route without AgentAuthGuard');
  return actor;
});
