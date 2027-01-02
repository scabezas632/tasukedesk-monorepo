import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { correctionPreviewSchema, correctPersonRequestSchema } from '@tasuke/contracts';
import type { CorrectionPreview, CorrectPersonRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CorrectPerson, PreviewCorrection } from '../../application/correcting.js';

/** Any text up to a bound: what is not the id of one of them is "not found" (404). */
const requestPath = z.object({ id: z.string().min(1).max(100) });
type RequestPath = z.infer<typeof requestPath>;

/** To correct the name or the address of who asks for it (ADR-0191 §5). Only the «Responsable de privacidad» gets in. Nothing of it is cached, and nothing in this file logs. */
@Controller({ path: 'privacy/requests', version: '1' })
@UseGuards(AgentAuthGuard)
export class CorrectionsController {
  constructor(
    private readonly previewCorrection: PreviewCorrection,
    private readonly correctPerson: CorrectPerson,
  ) {}

  /** What we have of who was marked, and the products where it has to be corrected too. 409 `PERSONAL_DATA_REQUEST_NOT_CORRECTION` for another kind of request. */
  @Get(':id/correction')
  @Header('Cache-Control', 'no-store')
  @ApiOk(correctionPreviewSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async preview(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<CorrectionPreview> {
    const { contacts } = orProblem(await this.previewCorrection.execute({ actor, requestId: path.id }));
    return { contacts: contacts.map((contact) => ({ ...contact, products: [...contact.products] })) };
  }

  /**
   * Corrects one of them, and the copy in each of their tickets, ended and frozen ones too. Messages stay as they were written. 409 `PERSONAL_DATA_IDENTITY_NOT_CHECKED` before the
   * identity is checked, and `PERSONAL_DATA_ADDRESS_TAKEN` for an address that another contact has.
   */
  @Post(':id/correction')
  @HttpCode(204)
  @ApiNoContent({ description: 'It is corrected' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async correct(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: correctPersonRequestSchema }) body: CorrectPersonRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.correctPerson.execute({ actor, requestId: path.id, ...body }));
  }
}
