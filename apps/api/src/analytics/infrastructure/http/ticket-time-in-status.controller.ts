import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ticketTimeInStatusSchema } from '@tasuke/contracts';
import type { TicketTimeInStatus } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetTicketTimeInStatus } from '../../application/get-ticket-time-in-status.js';

const ticketPath = z.object({ ticketId: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;

/**
 * The time a ticket spent in each status over HTTP (ADR-0114). The guard only authenticates an agent (golden rule 9); the use case decides who reads it, with the
 * ADR-0063 rule of the ticket itself: whoever may not read the ticket gets the same 404 as when reading it.
 */
@Controller({ path: 'tickets/:ticketId/time-in-status', version: '1' })
export class TicketTimeInStatusController {
  constructor(private readonly getTicketTimeInStatus: GetTicketTimeInStatus) {}

  /**
   * The intervals of the ticket in order, with the status names, and the total per status, in wall-clock and business seconds (the product's calendar now). A ticket
   * made by a move also carries its direct origin's intervals, limited to the origin's number, product and the intervals (never its messages, subject or contact).
   * An imported ticket and one the projection has not seen yet answer no intervals. 404 to whoever does not read the ticket.
   */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketTimeInStatusSchema)
  @ApiProblems(401, 404, 500)
  async read(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketTimeInStatus> {
    const view = orProblem(await this.getTicketTimeInStatus.execute({ actor, ticketId: path.ticketId }));
    return { ...view, intervals: view.intervals.map((interval) => ({ ...interval })), totals: view.totals.map((total) => ({ ...total })), origin: view.origin === null ? null : { ...view.origin, intervals: view.origin.intervals.map((interval) => ({ ...interval })) } };
  }
}
