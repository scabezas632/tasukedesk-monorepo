import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../domain/identity.errors.js';
import { SIGN_IN_OPTIONS_RATE_LIMITER } from '../../identity.tokens.js';
import { addressGroupOf } from './client-address.js';

/**
 * F67: the limit of `GET /v1/auth/sign-in-options` per client address (IPv6 by /64), a limiter of its own. The login page is read through the panel's server, the same
 * address every sign-in comes from, so its loads never spend the sign-in brake (`ExchangeAddressGuard`): a busy login page cannot shut sign-in. Lenient (a read of public,
 * cached data) and only a flood guard. The address is a key only, never logged or repeated; a refusal is a constant event and a 429 problem with `Retry-After`.
 */
@Injectable()
export class SignInOptionsAddressGuard implements CanActivate {
  private readonly logger = new Logger(SignInOptionsAddressGuard.name);

  constructor(@Inject(SIGN_IN_OPTIONS_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ readonly ip?: string }>();
    const decision = await this.limiter.consume(addressGroupOf(request.ip));
    if (decision.allowed) return true;
    this.logger.warn('sign_in_options_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}
