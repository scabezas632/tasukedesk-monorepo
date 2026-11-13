import { Body, Controller, Param, Post, UseGuards } from '@nestjs/common';
import { openInternalRequestRequestSchema, ticketOpenedSchema } from '@tasuke/contracts';
import type { OpenInternalRequestRequest, TicketOpened } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { OpenInternalRequest } from '../../application/open-internal-request.js';

const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;

/**
 * Internal requests to another product (ADR-0110 §2, §7). Agents only: the guard authenticates, and the use case decides who reads the origin ticket (404 to
 * whoever does not) and which products are targets.
 */
@Controller({ path: 'tickets', version: '1' })
@UseGuards(AgentAuthGuard)
export class InternalRequestsController {
  constructor(private readonly openInternalRequest: OpenInternalRequest) {}

  /**
   * «Abrir solicitud a otro producto»: opens a ticket (`source: INTERNAL`) in a product that receives internal requests, with the agent's contact as its requester and
   * the description as its first message, and records that this ticket depends on it. Nothing of this ticket is copied. 201 answers the id and the number of the new
   * ticket. 422 `INTERNAL_REQUEST_TARGET_NOT_AVAILABLE` for a target that does not receive them, is this ticket's own product, is inactive or does not exist; 422
   * `TOPIC_NOT_AVAILABLE` for a topic that is not an active topic of the target; 409 `TICKET_NOT_MODIFIABLE` for a CLOSED, discarded or triage ticket.
   */
  @Post(':id/internal-requests')
  @ApiOk(ticketOpenedSchema, { status: 201, description: 'The ticket was opened in the target product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async open(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: openInternalRequestRequestSchema }) body: OpenInternalRequestRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketOpened> {
    const opened = orProblem(
      await this.openInternalRequest.execute({
        actor,
        originTicketId: path.id,
        targetProductId: body.targetProductId,
        subject: body.subject,
        description: body.description,
        ...(body.topicId === undefined ? {} : { topicId: body.topicId }),
      }),
    );
    return { id: opened.ticketId, number: opened.number };
  }
}
