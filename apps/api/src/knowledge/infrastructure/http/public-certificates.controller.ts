import { Controller, Get, Header, Param, Req, Res, UseGuards } from '@nestjs/common';
import { certificateCodePathSchema } from '@tasuke/contracts';
import { PublicPageHeaders } from '../../../shared/infrastructure/http/public-page-headers.js';
import { GetCertificatePage } from '../../application/get-certificate-page.js';
import { CertificateAddressGuard, CertificateCodeGuard } from './certificate-page.guards.js';
import type { CertificatePageRequest } from './certificate-page.guards.js';
import { renderCertificatePage } from './certificate-page.js';

/** ADR-0170 §7: the page of a certificate, for anybody with its link. Nobody signs in to read it, and it takes nothing from whoever does. */
@Controller({ path: 'public/certificates', version: '1' })
@UseGuards(CertificateAddressGuard, CertificateCodeGuard)
export class PublicCertificatesController {
  constructor(private readonly page: GetCertificatePage) {}

  /** An HTML page. 404, also a page, when the link is not one, when its person or the product keeps the certificate private, while the product is not active, and when it no longer exists: it never says which. */
  @Get(':code')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @PublicPageHeaders()
  async show(@Param({ schema: certificateCodePathSchema }) path: { code: string }, @Req() request: CertificatePageRequest, @Res({ passthrough: true }) response: { status(code: number): void }): Promise<string> {
    const code = request.certificateCode === path.code ? path.code : undefined;
    const view = await this.page.execute({ code, acceptLanguage: request.headers['accept-language'] });
    if (view.certificate === null) response.status(404);
    return renderCertificatePage(view);
  }
}
