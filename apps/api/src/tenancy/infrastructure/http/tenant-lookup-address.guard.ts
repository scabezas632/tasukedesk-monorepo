import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import { TENANT_LOOKUP_RATE_LIMITER } from '../../tenancy.tokens.js';

/**
 * S9: the limit of `GET /v1/tenants/by-slug/{slug}` per client address (IPv6 by /64), a limiter of its own like the sign-in options' (F67): the panel's lookups never spend
 * the sign-in brake. Lenient and only a flood guard against walking the slugs. The address is a key only, never logged or repeated; a refusal is a constant event and a 429
 * problem with `Retry-After`.
 */
@Injectable()
export class TenantLookupAddressGuard implements CanActivate {
  private readonly logger = new Logger(TenantLookupAddressGuard.name);

  constructor(@Inject(TENANT_LOOKUP_RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ readonly ip?: string }>();
    const decision = await this.limiter.consume(addressGroupOf(request.ip));
    if (decision.allowed) return true;
    this.logger.warn('tenant_lookup_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}
