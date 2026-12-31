import { Controller, Get, Inject, NotFoundException, Query, Req, Res, UseFilters, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PortalSessions } from '../../../contacts/application/portal-sessions.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ShowAcademyPortal } from '../../application/show-academy-portal.js';
import { ACADEMY_PORTAL_PAGE_HEADERS } from '../../knowledge.tokens.js';
import { AcademyPortalFailureFilter } from './academy-portal-failure.filter.js';
import { PORTAL_ARTICLE, renderAcademyPortal } from './academy-portal-page.js';
import { cookieIn, SESSION_COOKIE } from './academy-portal.cookies.js';
import { AcademyPortalAddressGuard, AcademyPortalDomainGuard, domainOf } from './academy-portal.guards.js';
import type { AcademyPortalRequest } from './academy-portal.guards.js';

/**
 * ADR-0176 §3, §5: the page at `/` of the domain of a portal, the welcome or the academy. Anybody opens it: what it shows without a session is public, and with one, the academy asks the API as
 * that customer. It is for a browser, so it is in no client.
 */
@ApiExcludeController()
@Controller({ path: 'public/academy', version: '1' })
@UseGuards(AcademyPortalAddressGuard, AcademyPortalDomainGuard)
@UseFilters(AcademyPortalFailureFilter)
export class AcademyPortalPageController {
  constructor(
    private readonly portal: ShowAcademyPortal,
    private readonly sessions: PortalSessions,
    @Inject(ACADEMY_PORTAL_PAGE_HEADERS) private readonly headers: Readonly<Record<string, string>>,
  ) {}

  @Get()
  async open(@Req() request: AcademyPortalRequest, @Query() query: Readonly<Record<string, unknown>>, @Res({ passthrough: true }) response: { setHeader(name: string, value: string): unknown }): Promise<string> {
    const [domain, acceptLanguage] = [domainOf(request), request.headers['accept-language']];
    const secret = cookieIn(request.headers['cookie'], SESSION_COOKIE);
    const signedIn = secret !== undefined && (await this.sessions.isOpen(domain, secret));
    const page = await this.portal.execute({ domain, acceptLanguage: typeof acceptLanguage === 'string' ? acceptLanguage : undefined, signedIn });
    if (page.isNone()) throw new NotFoundException();
    for (const [name, value] of Object.entries(this.headers)) response.setHeader(name, value);
    if (signedIn) return renderAcademyPortal(page.unwrap(), { signedIn: true });
    const article = query[PORTAL_ARTICLE];
    return renderAcademyPortal(page.unwrap(), { signedIn: false, refused: query['sign-in'] === 'failed', articleId: typeof article === 'string' ? canonicalUuid(article) : undefined });
  }
}
