import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../domain/identity.errors.js';
import { EXCHANGE_RATE_LIMITER } from '../../identity.tokens.js';

/** The client the limiter counts when the request carries no address (a socket that is already gone): they share one bucket, so none is ever free. */
const UNKNOWN_CLIENT = 'unknown';

/**
 * Counts the callers of the token exchange (docs/07): the one endpoint anyone can reach before authenticating, where each attempt can cost a key set fetch. It runs BEFORE
 * the body is read or the token verified, so a refused request costs nothing, and it only decides who may knock: authentication stays in the use case and the guards
 * (golden rule 9). The client is its address (`request.ip`), which is personal data: it is never logged or repeated, and the refusal is a constant event and a 429 problem
 * with `Retry-After` (RFC 6585, RFC 9110).
 */
@Injectable()
export class ExchangeRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(ExchangeRateLimitGuard.name);

  constructor(@Inject(EXCHANGE_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ readonly ip?: string }>();
    const decision = await this.limiter.consume(request.ip ?? UNKNOWN_CLIENT);
    if (decision.allowed) return true;
    this.logger.warn('token_exchange_rate_limited'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}
