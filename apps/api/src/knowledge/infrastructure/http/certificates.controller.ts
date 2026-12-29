import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { annulCertificateRequestSchema, issuedCertificateSchema } from '@tasuke/contracts';
import type { AnnulCertificateRequest, IssuedCertificate } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AnnulCertificate } from '../../application/certificate-annulment.js';
import { issuedCertificate } from './completion.views.js';

const certificatePath = z.object({ id: z.string().min(1).max(100) });
type CertificatePath = z.infer<typeof certificatePath>;

/** The certificates a product gave, for its editors (ADR-0170 §7, §9), who find them next to who earned them: in the completions of an article, a course or a path and the passes of an exam. */
@Controller({ path: 'knowledge/certificates', version: '1' })
@UseGuards(AgentAuthGuard)
export class CertificatesController {
  constructor(private readonly annulCertificate: AnnulCertificate) {}

  /**
   * Annuls a certificate, for good: whose it is sees that it was, and when, and is not issued another. The `reason` is for the team only: 422 `INVALID_ANNULMENT` without one, or with one that is
   * too long or of several lines. 404 `CERTIFICATE_NOT_FOUND` also for whoever does not edit in its product; 409 `CERTIFICATE_ANNULLED` when it already was.
   */
  @Post(':id/annulment')
  @HttpCode(200)
  @ApiOk(issuedCertificateSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422, 500)
  async annul(@Param({ schema: certificatePath }) path: CertificatePath, @Body({ schema: annulCertificateRequestSchema }) { reason }: AnnulCertificateRequest, @CurrentActor() actor: AgentActorRef): Promise<IssuedCertificate> {
    return issuedCertificate(orProblem(await this.annulCertificate.execute({ actor, certificateId: path.id, reason })));
  }
}
