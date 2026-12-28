import { Body, Controller, Get, HttpCode, Logger, Post, Query, Req, Res, UseFilters, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PortalSessions } from '../../../contacts/application/portal-sessions.js';
import { BeginPortalVisit, FinishPortalVisit, ReturnToPortal } from '../../../contacts/application/portal-sign-in.js';
import { CustomerAuthenticationFailedError } from '../../../contacts/domain/customer-authentication.errors.js';
import type { PortalSignInFailedError } from '../../../contacts/domain/portal-session.errors.js';
import { BEARER_CHALLENGE } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { PublicPageHeaders } from '../../../shared/infrastructure/http/public-page-headers.js';
import { None } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { AcademyPortalFailureFilter } from './academy-portal-failure.filter.js';
import { PORTAL_ARTICLE } from './academy-portal-page.js';
import { cookieIn, cookieUntil, noCookie, SESSION_COOKIE, VISIT_COOKIE } from './academy-portal.cookies.js';
import { AcademyPortalAddressGuard, AcademyPortalDomainGuard, AcademyPortalPageGuard, domainOf } from './academy-portal.guards.js';
import type { AcademyPortalRequest } from './academy-portal.guards.js';

interface Answer {
  status(code: number): void;
  setHeader(name: string, value: string | string[]): void;
}

/** A token of a product is about 1 KB; the rest is no token. */
const MAX_TOKEN = 8_192;
const MAX_CODE = 128;
const textIn = (fields: unknown, name: string, max: number): string | undefined => {
  const value = typeof fields === 'object' && fields !== null ? (fields as Record<string, unknown>)[name] : undefined;
  return typeof value === 'string' && value !== '' && value.length <= max ? value : undefined;
};

/**
 * Entering the portal of an academy with the account of the product, and leaving it (ADR-0176 §4, §5). They are for a browser, at the short addresses of the domain of the portal (`/sign-in`…), so they
 * are in no client. A failure never says why: it leads to the page, which offers to try again, and the log has a constant code.
 */
@ApiExcludeController()
@Controller({ path: 'public/academy', version: '1' })
@UseGuards(AcademyPortalAddressGuard, AcademyPortalDomainGuard)
export class AcademyPortalSignInController {
  private readonly logger = new Logger(AcademyPortalSignInController.name);

  constructor(
    private readonly begin: BeginPortalVisit,
    private readonly comeBack: ReturnToPortal,
    private readonly finish: FinishPortalVisit,
    private readonly sessions: PortalSessions,
  ) {}

  /** «Entrar con …»: begins a visit in this browser and leads to the page of the product. */
  @Post('sign-in')
  @UseFilters(AcademyPortalFailureFilter)
  @UseGuards(AcademyPortalPageGuard)
  @PublicPageHeaders()
  async signIn(@Req() request: AcademyPortalRequest, @Body() body: unknown, @Res({ passthrough: true }) response: Answer): Promise<string> {
    const begun = await this.begin.execute({ domain: domainOf(request), articleId: canonicalUuid(textIn(body, PORTAL_ARTICLE, 64) ?? '') });
    if (begun.isErr()) return this.refused(begun.unwrapErr(), response);
    const { visit, expiresAt, location } = begun.unwrap();
    response.setHeader('Set-Cookie', cookieUntil(VISIT_COOKIE, visit, expiresAt));
    return goTo(location, response);
  }

  /** The form of the product, with its token in the body: it comes from another site, so it brings no cookie and lets nobody in. */
  @Post('sign-in/return')
  @UseFilters(AcademyPortalFailureFilter)
  @PublicPageHeaders()
  async back(@Req() request: AcademyPortalRequest, @Body() body: unknown, @Res({ passthrough: true }) response: Answer): Promise<string> {
    const returned = await this.comeBack.execute({ domain: domainOf(request), token: textIn(body, 'token', MAX_TOKEN) ?? '' });
    return returned.isErr() ? this.refused(returned.unwrapErr(), response) : goTo(`/sign-in/finish?${new URLSearchParams({ code: returned.unwrap().code }).toString()}`, response);
  }

  /** The end of the visit, in the browser that began it. */
  @Get('sign-in/finish')
  @UseFilters(AcademyPortalFailureFilter)
  @PublicPageHeaders()
  async end(@Req() request: AcademyPortalRequest, @Query() query: unknown, @Res({ passthrough: true }) response: Answer): Promise<string> {
    const { cookie } = request.headers;
    const finished = await this.finish.execute({ domain: domainOf(request), code: textIn(query, 'code', MAX_CODE) ?? '', visit: cookieIn(cookie, VISIT_COOKIE) });
    if (finished.isErr()) return this.refused(finished.unwrapErr(), response);
    const before = cookieIn(cookie, SESSION_COOKIE);
    if (before !== undefined) await this.sessions.end(before);
    const { secret, expiresAt, articleId } = finished.unwrap();
    response.setHeader('Set-Cookie', [cookieUntil(SESSION_COOKIE, secret, expiresAt), noCookie(VISIT_COOKIE)]);
    return goTo(articleId === null ? '/' : `/?${PORTAL_ARTICLE}=${articleId}`, response);
  }

  /** «Salir»: of the portal, and not of the product. */
  @Post('sign-out')
  @UseFilters(AcademyPortalFailureFilter)
  @UseGuards(AcademyPortalPageGuard)
  @PublicPageHeaders()
  async signOut(@Req() request: AcademyPortalRequest, @Res({ passthrough: true }) response: Answer): Promise<string> {
    const secret = cookieIn(request.headers['cookie'], SESSION_COOKIE);
    if (secret !== undefined) await this.sessions.end(secret);
    response.setHeader('Set-Cookie', noCookie(SESSION_COOKIE));
    return goTo('/', response);
  }

  /** The short token that the page gives the academy. The same 401 as the academy's once the session ended. */
  @Post('token')
  @HttpCode(200)
  @UseGuards(AcademyPortalPageGuard)
  @PublicPageHeaders()
  async token(@Req() request: AcademyPortalRequest): Promise<{ readonly accessToken: string; readonly expiresIn: number }> {
    const secret = cookieIn(request.headers['cookie'], SESSION_COOKIE);
    const token = secret === undefined ? None : await this.sessions.tokenFor(domainOf(request), secret);
    if (token.isNone()) throw new DomainProblemException(new CustomerAuthenticationFailedError('PORTAL_SESSION_ENDED'), BEARER_CHALLENGE);
    return token.unwrap();
  }

  private refused({ reason }: PortalSignInFailedError, response: Answer): string {
    this.logger.warn(`academy_portal_sign_in_failed reason=${reason}`);
    return goTo('/?sign-in=failed', response);
  }
}

/** 303: whatever the browser sent, it asks for the next one with a GET, and never sends a token twice. */
function goTo(location: string, response: Answer): string {
  response.status(303);
  response.setHeader('Location', location);
  return '';
}
