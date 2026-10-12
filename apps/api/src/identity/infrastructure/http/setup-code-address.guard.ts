import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../domain/identity.errors.js';
import { SETUP_CODE_RATE_LIMITER } from '../../identity.tokens.js';
import { addressGroupOf } from './client-address.js';

/**
 * ADR-0052 §4: the brake on guessing a setup code. A start of a sign-in that brings `setupCode` spends a unit of the client address (IPv6 by /64), right or wrong, before the
 * code is looked at; a start without one spends nothing here. A code has 150 random bits, so this is defense in depth. The address is a key only, never logged; a refusal is
 * a constant event and a 429 problem with `Retry-After`. On Express the body is parsed before guards run.
 */
@Injectable()
export class SetupCodeAddressGuard implements CanActivate {
  private readonly logger = new Logger(SetupCodeAddressGuard.name);

  constructor(@Inject(SETUP_CODE_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ readonly ip?: string; readonly body?: unknown }>();
    const body = request.body;
    if (typeof body !== 'object' || body === null || (body as { setupCode?: unknown }).setupCode === undefined) return true;
    const decision = await this.limiter.consume(addressGroupOf(request.ip));
    if (decision.allowed) return true;
    this.logger.warn('setup_code_rate_limited scope=address');
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}
