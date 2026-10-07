import { Body, Controller, Header, HttpCode, Logger, Post, Req, UseGuards } from '@nestjs/common';
import { accessTokenSchema, exchangeTokenRequestSchema } from '@tasuke/contracts';
import type { AccessToken, ExchangeTokenRequest } from '@tasuke/contracts';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { ExchangeAgentToken } from '../../application/exchange-agent-token.js';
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
}
