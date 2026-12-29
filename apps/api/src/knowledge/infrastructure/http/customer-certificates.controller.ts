import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { customerCertificateSchema, offeredCertificateListSchema, shareCertificateRequestSchema } from '@tasuke/contracts';
import type { CustomerCertificate, OfferedCertificate, OfferedCertificateList, ShareCertificateRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { AllowsPortalSession, ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { PortalAddress } from '../../../shared/infrastructure/http/portal-address.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CorrectCertificateName, ListCustomerCertificates, OpenCertificate, ShareCertificate } from '../../application/customer-certificates.js';
import type { CustomerCertificate as CustomerCertificateState, OfferedCertificate as OfferedCertificateState } from '../../application/customer-certificates.js';
import { qrCodeOf } from '../qr-code.js';
import { certificateLook } from './completion.views.js';

const certificatePath = z.object({ id: z.string().min(1).max(100) });
type CertificatePath = z.infer<typeof certificatePath>;

const offeredCertificate = ({ annulledAt, design, brand, signature, publicLink, ...certificate }: OfferedCertificateState, portal: string | undefined): OfferedCertificate => ({
  ...certificate,
  ...certificateLook({ design, brand }, portal),
  signature: signature === null ? null : { ...signature },
  annulledAt: annulledAt?.toISOString() ?? null,
  publicLink: publicLink === null ? null : { ...publicLink },
});

/** With the code of its public address, which is only a way to draw it. An annulled one has none, as in its page. */
const customerCertificate = ({ currentName, issuedAt, ...certificate }: CustomerCertificateState, portal: string | undefined): CustomerCertificate => {
  const url = certificate.annulledAt === null ? (certificate.publicLink?.url ?? null) : null;
  return { ...offeredCertificate(certificate, portal), name: certificate.name, currentName, issuedAt: issuedAt.toISOString(), qr: url === null ? null : qrCodeOf(url) };
};

/** The certificates of a customer (ADR-0170 §7, §8), under `/v1/me`. Each has the id of the article, the course or the path it is of. Only a customer gets in, and to their own (golden rule 9). */
@Controller({ path: 'me/certificates', version: '1' })
@UseGuards(ContactAuthGuard)
@AllowsPortalSession()
export class CustomerCertificatesController {
  constructor(
    private readonly listCertificates: ListCustomerCertificates,
    private readonly openCertificate: OpenCertificate,
    private readonly correctName: CorrectCertificateName,
    private readonly shareCertificate: ShareCertificate,
  ) {}

  /** «Mis certificados», the last one first: those that were issued, annulled ones included, and those the customer earned and never opened. It issues none. */
  @Get()
  @ApiOk(offeredCertificateListSchema)
  @ApiProblems(401, 403, 500, 503)
  async list(@CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<OfferedCertificateList> {
    return { items: (await this.listCertificates.execute({ actor })).map((certificate) => offeredCertificate(certificate, portal)) };
  }

  /**
   * Opens a certificate. The first time it is issued, with the name the product sends, and it says the same from then on; said again it is the same one. 404 `CERTIFICATE_NOT_FOUND` for what the
   * customer did not earn, or gives none; 409 `CERTIFICATE_NAME_MISSING` while their product sends no name, or an e-mail address in its place.
   */
  @Put(':id')
  @ApiOk(customerCertificateSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  async open(@Param({ schema: certificatePath }) path: CertificatePath, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<CustomerCertificate> {
    return customerCertificate(orProblem(await this.openCertificate.execute({ actor, certificateId: path.id })), portal);
  }

  /**
   * Issues the certificate again with the name the product sends now, which is where a wrong one is corrected; nothing else of it changes. With the same name it is as it was. 404
   * `CERTIFICATE_NOT_FOUND` for one that was never opened; 409 `CERTIFICATE_ANNULLED`, and `CERTIFICATE_NAME_MISSING` as for opening it.
   */
  @Put(':id/name')
  @ApiOk(customerCertificateSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  async correct(@Param({ schema: certificatePath }) path: CertificatePath, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<CustomerCertificate> {
    return customerCertificate(orProblem(await this.correctName.execute({ actor, certificateId: path.id })), portal);
  }

  /**
   * «Es público» (ADR-0170 §7): from then on anybody with its link reads it, with the name it has, until the customer says otherwise. It is always the same link. 404
   * `CERTIFICATE_NOT_FOUND` for one that was never opened; 409 `CERTIFICATE_LINK_NOT_OFFERED` while the product offers none, and `CERTIFICATE_ANNULLED`. Making it private again is never refused.
   */
  @Put(':id/public-link')
  @ApiOk(customerCertificateSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422, 500, 503)
  async share(@Param({ schema: certificatePath }) path: CertificatePath, @Body({ schema: shareCertificateRequestSchema }) body: ShareCertificateRequest, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<CustomerCertificate> {
    return customerCertificate(orProblem(await this.shareCertificate.execute({ actor, certificateId: path.id, shared: body.shared })), portal);
  }
}
