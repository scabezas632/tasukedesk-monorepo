import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { TENANT_CONTEXT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import { FIELD_REQUEST_RATE_LIMITER, FIELD_REQUEST_TOKENS } from '../../ticketing.tokens.js';
import type { FieldRequestTokens } from '../links/field-request-tokens.js';
import type { FieldRequestHttpRequest } from './field-request.http.js';

/** ADR-0145 §9: how often one address may open or send the page, before its token is looked at. */
@Injectable()
export class FieldRequestAddressGuard implements CanActivate {
  private readonly logger = new Logger(FieldRequestAddressGuard.name);

  constructor(@Inject(FIELD_REQUEST_RATE_LIMITER) private readonly limiter: Pick<RateLimiter, 'consume'>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FieldRequestHttpRequest>();
    const decision = await this.limiter.consume(addressGroupOf(request.ip));
    if (decision.allowed) return true;
    this.logger.warn('field_request_rate_limited scope=address');
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}

/**
 * Golden rule 9: only verifies the token of the link and stamps its organization. Whether the request still lets its customer do anything is the use case's to say.
 * A token that does not verify goes on without claims: the page answers it like a link that expired.
 */
@Injectable()
export class FieldRequestTokenGuard implements CanActivate {
  constructor(
    @Inject(FIELD_REQUEST_TOKENS) private readonly tokens: Pick<FieldRequestTokens, 'verify'>,
    @Inject(TENANT_CONTEXT) private readonly tenants: TenantContext,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FieldRequestHttpRequest>();
    const claims = await this.tokens.verify(request.params.token ?? '');
    if (claims === undefined) return true;
    this.tenants.set(claims.tenantId);
    request.fieldRequestClaims = claims;
    return true;
  }
}
