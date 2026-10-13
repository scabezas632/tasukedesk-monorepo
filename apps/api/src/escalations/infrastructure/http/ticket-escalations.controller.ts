import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { escalateTicketRequestSchema, escalationCreatedSchema, ticketEscalationListSchema } from '@tasuke/contracts';
import type { EscalateTicketRequest, EscalationCreated, TicketEscalationList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { EscalateTicket } from '../../application/escalate-ticket.js';
import { ListTicketEscalations } from '../../application/escalation-queries.js';
import { summaryToWire } from './escalation-wire.js';

const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;

/** The escalations of a ticket (ADR-0055): opening one from the ticket, and reading the ones the caller may read. Agents only. */
@Controller({ path: 'tickets', version: '1' })
@UseGuards(AgentAuthGuard)
export class TicketEscalationsController {
  constructor(
    private readonly escalateTicket: EscalateTicket,
    private readonly listTicketEscalations: ListTicketEscalations,
  ) {}

  /**
   * "Derivar" (ADR-0055 §1, §8): a member of the ticket's owner help desk, to a team of level 2 or more of its product, with a reason and a summary. The first open
   * escalation of the ticket moves it to internal review. 409 `TICKET_NOT_ESCALATABLE` for a ticket in triage, discarded, SOLVED or CLOSED; 422
   * `INVALID_ESCALATION_TARGET` for a team that cannot receive it; 403 to whoever sees the ticket and is not of its help desk; 404 to anyone else.
   */
  @Post(':id/escalations')
  @ApiOk(escalationCreatedSchema, { status: 201 })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async escalate(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: escalateTicketRequestSchema }) body: EscalateTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<EscalationCreated> {
    return orProblem(await this.escalateTicket.execute({ actor, ticketId: path.id, teamId: body.teamId, reason: body.reason, summary: body.summary }));
  }

  /** The escalations of the ticket the caller may read, oldest first, without their texts. 404 to whoever sees neither the ticket nor any of them. */
  @Get(':id/escalations')
  @ApiOk(ticketEscalationListSchema)
  @ApiProblems(401, 404, 500)
  async list(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketEscalationList> {
    return { items: orProblem(await this.listTicketEscalations.execute({ actor, ticketId: path.id })).map(summaryToWire) };
  }
}
