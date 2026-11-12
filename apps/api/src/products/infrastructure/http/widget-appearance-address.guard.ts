import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { WIDGET_APPEARANCE_RATE_LIMITER } from '../../products.tokens.js';

/**
 * Flood guard of the public `GET /v1/widget/appearance` (ADR-0107 §18), per client address (IPv6 by /64), a limiter of its own like the tenant lookup's. It only
 * counts: nobody is authenticated on this route. The address is a key only, never logged or repeated; a refusal is a constant event and a 429 with `Retry-After`.
 */
@Injectable()
export class WidgetAppearanceAddressGuard implements CanActivate {
  private readonly logger = new Logger(WidgetAppearanceAddressGuard.name);

  constructor(@Inject(WIDGET_APPEARANCE_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ readonly ip?: string }>();
    const decision = await this.limiter.consume(addressGroupOf(request.ip));
    if (decision.allowed) return true;
    this.logger.warn('widget_appearance_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}
