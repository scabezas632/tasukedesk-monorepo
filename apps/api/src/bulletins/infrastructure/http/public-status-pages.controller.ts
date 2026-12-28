import { Controller, Get, Header, Param, Req, Res, UseGuards } from '@nestjs/common';
import { organizationStatusPagePathSchema, statusPagePathSchema } from '@tasuke/contracts';
import { PublicPageHeaders } from '../../../shared/infrastructure/http/public-page-headers.js';
import { GetStatusPage } from '../../application/get-status-page.js';
import { StatusPageAddressGuard, StatusPageOrganizationGuard } from './status-page.guards.js';
import type { StatusPageRequest } from './status-page.guards.js';
import { renderStatusPage, renderUnavailableStatusPage } from './status-page.js';

interface PageAnswer {
  status(code: number): void;
  setHeader(name: string, value: string): void;
}

/** ADR-0173 §8: the public status pages, for anybody with the link. Nobody signs in to read one, and it takes nothing from whoever does. */
@Controller({ path: 'public/status', version: '1' })
@UseGuards(StatusPageAddressGuard, StatusPageOrganizationGuard)
export class PublicStatusPagesController {
  constructor(private readonly page: GetStatusPage) {}

  /** An HTML page. 404, also a page, for one that is off, one that never was and what is no address: it never says which. The address that a page had leads to the one it has (302). */
  @Get(':slug')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @PublicPageHeaders()
  show(@Param({ schema: statusPagePathSchema }) { slug }: { slug: string }, @Req() request: StatusPageRequest, @Res({ passthrough: true }) response: PageAnswer): Promise<string> {
    return this.answer(slug, request, response);
  }

  /** The same where several organizations share the installation: the address says whose the page is. */
  @Get(':organization/:slug')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @PublicPageHeaders()
  showOfOrganization(@Param({ schema: organizationStatusPagePathSchema }) { slug }: { slug: string }, @Req() request: StatusPageRequest, @Res({ passthrough: true }) response: PageAnswer): Promise<string> {
    return this.answer(slug, request, response);
  }

  private async answer(slug: string, request: StatusPageRequest, response: PageAnswer): Promise<string> {
    const view = await this.page.execute({ tenantId: request.statusPageTenant, slug, acceptLanguage: request.headers['accept-language'] });
    if (view.kind === 'PAGE') return renderStatusPage(view, view.url);
    response.status(view.kind === 'MOVED' ? 302 : 404);
    if (view.kind === 'UNAVAILABLE') return renderUnavailableStatusPage(view.locale);
    response.setHeader('Location', view.url);
    return '';
  }
}
