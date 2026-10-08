import { Body, Controller, Header, HttpCode, Logger, Post, Req, UseGuards } from '@nestjs/common';
import { accessTokenSchema, agentSessionSchema, exchangeTokenRequestSchema, openSessionRequestSchema, refreshSessionRequestSchema, revokeSessionRequestSchema } from '@tasuke/contracts';
import type { AccessToken, AgentSession, ExchangeTokenRequest, OpenSessionRequest, RefreshSessionRequest, RevokeSessionRequest } from '@tasuke/contracts';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { ExchangeAgentToken } from '../../application/exchange-agent-token.js';
import { OpenAgentSession } from '../../application/open-agent-session.js';
import type { OpenedAgentSession } from '../../application/open-agent-session.js';
import { RefreshAgentSession } from '../../application/refresh-agent-session.js';
import { RevokeAgentSession } from '../../application/revoke-agent-session.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError } from '../../domain/identity.errors.js';
import { AGENT_TOKEN_TTL_SECONDS } from '../jose-agent-tokens.js';
import { ExchangeAddressBrake } from './exchange-address-brake.js';
import { ExchangeAddressGuard } from './exchange-address.guard.js';

/**
 * ADR-0016. Servers only (the panel BFF, a backoffice backend): never called from a browser. Two limits (docs/07), both a 429 with `Retry-After`: the budget of each
 * VERIFIED identity (in `ExchangeAgentToken`, so every agent has its own whatever the address of the server) and a coarse brake per client address that spends a unit
 * per attempt before the token is looked at and gives it back only when a token was issued (`ExchangeAddressGuard`, `ExchangeAddressBrake`). Answers 404 when the deployment configured no agent
 * identity provider or signing key: the feature does not exist there, and 503 would read as a transient outage. A 503
 * is reserved for a configured provider whose key set cannot be fetched (retry later).
 */
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly exchangeAgentToken: ExchangeAgentToken,
    private readonly openAgentSession: OpenAgentSession,
    private readonly refreshAgentSession: RefreshAgentSession,
    private readonly revokeAgentSession: RevokeAgentSession,
    private readonly addressBrake: ExchangeAddressBrake,
  ) {}

  @Post('exchange')
  @UseGuards(ExchangeAddressGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store') // RFC 6749 5.1: a token response is never cached
  @ApiOk(accessTokenSchema, { description: `A Tasuke agent access token, valid for ${AGENT_TOKEN_TTL_SECONDS / 60} minutes` })
  @ApiProblems(401, 404, 422, 500, 503)
  @ApiRateLimited()
  async exchange(@Body({ schema: exchangeTokenRequestSchema }) body: ExchangeTokenRequest, @Req() request: { readonly ip?: string }): Promise<AccessToken> {
    const result = await this.exchangeAgentToken.execute({ subjectToken: body.subjectToken });
    if (result.isErr()) {
      const error = result.unwrapErr();
      // The caller learns nothing; operators get a constant reason code (never the token or the subject).
      if (error instanceof AuthenticationFailedError) {
        this.logger.warn(`token_exchange_failed reason=${error.reason}${error.provider === undefined ? '' : ` provider=${error.provider}`}`);
      }
      if (error instanceof RateLimitedError) {
        this.logger.warn('token_exchange_rate_limited scope=identity'); // nothing about the identity
        throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
      }
      // The configured provider slug and a constant reason: enough to page the right team, nothing about the token.
      if (error instanceof IdentityProviderUnavailableError) this.logger.warn(`token_exchange_provider_unavailable provider=${error.provider} reason=${error.reason}`);
    }
    const issued = orProblem(result);
    // A token was issued: this was a login, not a knock. The guard spent a unit of the address before anything was verified; every other outcome (garbage, a provider outage, a
    // verified identity no active agent holds, the budget of an identity) keeps it. The signal is the success itself, not a reason.
    await this.addressBrake.refund(request.ip);
    return { accessToken: issued.accessToken, tokenType: 'Bearer', expiresIn: issued.expiresIn };
  }

  /**
   * ADR-0040. Opens the server-side session of the panel BFF: the same admission as the exchange (the same two limits, the same 404, 503 and 401) and, besides the access token, a refresh
   * token that exists only in this response. Servers only: the refresh token never reaches a browser.
   */
  @Post('sessions')
  @UseGuards(ExchangeAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(agentSessionSchema, { status: 201, description: `A session: a Tasuke agent access token (${AGENT_TOKEN_TTL_SECONDS / 60} minutes), the refresh token (shown once, rotates on every refresh) and when the session ends at the latest` })
  @ApiProblems(401, 404, 422, 500, 503)
  @ApiRateLimited()
  async openSession(@Body({ schema: openSessionRequestSchema }) body: OpenSessionRequest, @Req() request: { readonly ip?: string }): Promise<AgentSession> {
    const result = await this.openAgentSession.execute({ subjectToken: body.subjectToken });
    if (result.isErr()) {
      const error = result.unwrapErr();
      if (error instanceof AuthenticationFailedError) {
        this.logger.warn(`token_exchange_failed reason=${error.reason}${error.provider === undefined ? '' : ` provider=${error.provider}`}`);
      }
      if (error instanceof RateLimitedError) {
        this.logger.warn('token_exchange_rate_limited scope=identity');
        throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
      }
      if (error instanceof IdentityProviderUnavailableError) this.logger.warn(`token_exchange_provider_unavailable provider=${error.provider} reason=${error.reason}`);
    }
    const opened = orProblem(result);
    await this.addressBrake.refund(request.ip); // a session was opened: a login, not a knock
    return sessionOf(opened);
  }

  /**
   * ADR-0040. A refresh token for a new access token AND a new refresh token; the one presented is retired. Every refusal is the same 401 (an unknown, retired, expired or revoked token
   * look alike); a retired token that comes back outside a 30 second grace window revokes the session. Limits: the address brake of the exchange (a success gives its unit back) and
   * a budget per session (429 with `Retry-After`).
   */
  @Post('sessions/refresh')
  @UseGuards(ExchangeAddressGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(agentSessionSchema, { description: 'A new access token and a new refresh token; the previous refresh token no longer works' })
  @ApiProblems(401, 404, 409, 422, 500)
  @ApiRateLimited()
  async refreshSession(@Body({ schema: refreshSessionRequestSchema }) body: RefreshSessionRequest, @Req() request: { readonly ip?: string }): Promise<AgentSession> {
    const result = await this.refreshAgentSession.execute({ refreshToken: body.refreshToken });
    if (result.isErr()) {
      const error = result.unwrapErr();
      // The caller learns nothing; operators get a constant reason code (never the token, the subject or the session).
      if (error instanceof AuthenticationFailedError) {
        this.logger.warn(`session_refresh_failed reason=${error.reason}${error.provider === undefined ? '' : ` provider=${error.provider}`}`);
      }
      if (error instanceof RateLimitedError) {
        this.logger.warn('session_refresh_rate_limited scope=session');
        throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
      }
    }
    const refreshed = orProblem(result);
    await this.addressBrake.refund(request.ip);
    return sessionOf(refreshed);
  }

  /**
   * ADR-0040. The logout of the panel: ends the session of a refresh token (the current one or a retired one). 204 also for a token that is unknown or of a session that is over, so
   * the route cannot be used to learn which tokens exist. It shares the address brake and gives nothing back: a knock and a logout look alike.
   */
  @Post('sessions/revocation')
  @UseGuards(ExchangeAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiNoContent({ description: 'The session of the token is over, or there was none' })
  @ApiProblems(409, 422, 500)
  @ApiRateLimited()
  async revokeSession(@Body({ schema: revokeSessionRequestSchema }) body: RevokeSessionRequest): Promise<void> {
    orProblem(await this.revokeAgentSession.execute({ refreshToken: body.refreshToken }));
  }
}

const sessionOf = (opened: OpenedAgentSession): AgentSession => ({
  accessToken: opened.accessToken,
  tokenType: 'Bearer',
  expiresIn: opened.expiresIn,
  refreshToken: opened.refreshToken,
  sessionExpiresAt: opened.sessionExpiresAt.toISOString(),
});
