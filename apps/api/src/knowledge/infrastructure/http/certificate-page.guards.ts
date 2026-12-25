import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { TENANT_RESOLVER } from '../../../shared/infrastructure/directory/directory.tokens.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { CertificateLinks } from '../../application/ports/certificate-links.js';
import { CERTIFICATE_LINKS, CERTIFICATE_PAGE_RATE_LIMITER } from '../../knowledge.tokens.js';

export interface CertificatePageRequest {
  readonly ip?: string;
  readonly params: { readonly code?: string };
  readonly headers: { readonly 'accept-language'?: string };
  /** The code of the link, once its organization was entered. */
  certificateCode?: string;
}

/** ADR-0170 §7: how often one address may open these pages, before the link is looked at. */
@Injectable()
export class CertificateAddressGuard implements CanActivate {
  private readonly logger = new Logger(CertificateAddressGuard.name);

  constructor(@Inject(CERTIFICATE_PAGE_RATE_LIMITER) private readonly limiter: Pick<RateLimiter, 'consume'>) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const decision = await this.limiter.consume(addressGroupOf(context.switchToHttp().getRequest<CertificatePageRequest>().ip));
    if (decision.allowed) return true;
    this.logger.warn('certificate_page_rate_limited scope=address'); // nothing about the client
    throw new DomainProblemException(new RateLimitedError(decision.retryAfterSeconds), { 'Retry-After': String(decision.retryAfterSeconds) });
  }
}

/** Enters the organization the link says, when it is an active one. For any other, and for what is no link, the page answers as for one nobody was given. */
@Injectable()
export class CertificateCodeGuard implements CanActivate {
  constructor(
    @Inject(CERTIFICATE_LINKS) private readonly links: Pick<CertificateLinks, 'tenantOf'>,
    @Inject(TENANT_RESOLVER) private readonly tenants: Pick<TenantResolver, 'stampFromPublicLink'>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<CertificatePageRequest>();
    const code = request.params.code ?? '';
    const tenantId = this.links.tenantOf(code);
    if (tenantId !== undefined && (await this.tenants.stampFromPublicLink(tenantId)).isSome()) request.certificateCode = code;
    return true;
  }
}
