import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { ORGANIZATIONS_BY_SLUG } from '../../../shared/infrastructure/directory/directory.tokens.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { OrganizationsBySlug } from '../../../shared/infrastructure/tenancy/organizations-by-slug.js';
import type { RequestTenant } from '../../../shared/infrastructure/tenancy/request-tenant.js';
import { REQUEST_TENANT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { STATUS_PAGE_RATE_LIMITER } from '../../bulletins.tokens.js';

export interface StatusPageRequest {
  readonly ip?: string;
  readonly params: { readonly organization?: string };
  readonly headers: { readonly 'accept-language'?: string };
  /** The domain for these pages that it was sent to, if it was one of them (`customerAddressMiddleware`). */
  readonly statusDomain?: string;
  /** The organization of the address, once it was entered. */
  statusPageTenant?: string;
}

/** ADR-0173 §8: how often one address may open these pages, before the link is looked at. */
@Injectable()
export class StatusPageAddressGuard implements CanActivate {
  private readonly logger = new Logger(StatusPageAddressGuard.name);

  constructor(@Inject(STATUS_PAGE_RATE_LIMITER) private readonly limiter: Pick<RateLimiter, 'consume'>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const decision = await this.limiter.consume(addressGroupOf(context.switchToHttp().getRequest<StatusPageRequest>().ip));
    if (decision.allowed) return true;
    this.logger.warn('status_page_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}

/** Enters the organization that the address names, or that of the installation when it names none. Without one that is active, the page answers as one that was never there. */
@Injectable()
export class StatusPageOrganizationGuard implements CanActivate {
  constructor(
    @Inject(REQUEST_TENANT) private readonly installation: RequestTenant,
    @Inject(ORGANIZATIONS_BY_SLUG) private readonly organizations: Pick<OrganizationsBySlug, 'stamp'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StatusPageRequest>();
    const { organization } = request.params;
    const entered = organization === undefined ? this.installation.stamp() : await this.organizations.stamp(organization);
    if (entered.isSome()) request.statusPageTenant = entered.unwrap();
    return true;
  }
}
