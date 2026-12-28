import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { RequestTenant } from '../../../shared/infrastructure/tenancy/request-tenant.js';
import { REQUEST_TENANT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { normalizeOrigin } from '../../../shared/kernel/origin.js';
import { ACADEMY_PORTAL_RATE_LIMITER } from '../../knowledge.tokens.js';

export interface AcademyPortalRequest {
  readonly ip?: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  /** The domain of a portal that it was sent to, if it was one of them (`customerAddressMiddleware`). */
  readonly academyDomain?: string;
}
/** The domain of the portal that was asked for: `AcademyPortalDomainGuard` lets in no request without one. */
export const domainOf = ({ academyDomain }: AcademyPortalRequest): string => academyDomain ?? '';
const requestOf = (context: ExecutionContext): AcademyPortalRequest => context.switchToHttp().getRequest<AcademyPortalRequest>();

/** ADR-0176 §4: how often one address may ask, before anything is looked at. */
@Injectable()
export class AcademyPortalAddressGuard implements CanActivate {
  private readonly logger = new Logger(AcademyPortalAddressGuard.name);

  constructor(@Inject(ACADEMY_PORTAL_RATE_LIMITER) private readonly limiter: Pick<RateLimiter, 'consume'>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const decision = await this.limiter.consume(addressGroupOf(requestOf(context).ip));
    if (decision.allowed) return true;
    this.logger.warn('academy_portal_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}

/** Only the domains of the portals have these routes, in the organization of the installation. Anywhere else there is nothing. */
@Injectable()
export class AcademyPortalDomainGuard implements CanActivate {
  constructor(@Inject(REQUEST_TENANT) private readonly installation: RequestTenant) {}

  canActivate(context: ExecutionContext): boolean {
    if (requestOf(context).academyDomain === undefined || this.installation.stamp().isNone()) throw new NotFoundException();
    return true;
  }
}

/**
 * What only the page of the portal may ask: another site neither sends somebody to sign in, nor ends their session, nor asks for a token with their cookie. The browser says where a request comes from
 * (`Sec-Fetch-Site`, or `Origin` in an older one), and one that says neither is refused.
 */
@Injectable()
export class AcademyPortalPageGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { headers, academyDomain } = requestOf(context);
    const [site, origin] = [headers['sec-fetch-site'], normalizeOrigin(headers['origin'])];
    const own = site === undefined ? origin !== undefined && new URL(origin).hostname === academyDomain : site === 'same-origin';
    if (!own) throw new ForbiddenException();
    return true;
  }
}
