import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ticketBulkActionRequestSchema, ticketBulkActionResultsSchema } from '@tasuke/contracts';
import type { TicketBulkActionRequest, TicketBulkActionResults } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ApplyTicketBulkAction } from '../../application/apply-ticket-bulk-action.js';
import type { TicketBulkResult } from '../../application/apply-ticket-bulk-action.js';

/** One ticket's result on the wire: the code (and reason) of a refusal flat beside the outcome, absent otherwise. */
const wireOf = ({ ticketId, outcome, refusal }: TicketBulkResult): TicketBulkActionResults['results'][number] => ({
  ticketId,
  outcome,
  ...(refusal !== undefined && { code: refusal.code, ...(refusal.reason !== undefined && { reason: refusal.reason }) }),
});

/**
 * Bulk actions on tickets (ADR-0084): one action on the tickets an agent selected, each ticket through the use case of its single change. Agents only; the use
 * case authorizes each ticket (golden rule 9).
 */
@Controller({ path: 'ticket-bulk-actions', version: '1' })
@UseGuards(AgentAuthGuard)
export class TicketBulkActionsController {
  constructor(private readonly applyBulkAction: ApplyTicketBulkAction) {}

  /**
   * Applies the action to each selected ticket, one after the other, and answers 200 with each ticket's outcome in the order of `ticketIds`: `CHANGED`,
   * `UNCHANGED` or `REFUSED` with the code its single change would answer (`TICKET_NOT_FOUND` for a ticket the agent does not see), or `INTERNAL_ERROR` when one failed unexpectedly. 422 `VALIDATION_FAILED` for no
   * ticket, more than 100, a repeat, a main ticket outside the selection or an invalid action; 422 `TICKETS_OF_SEVERAL_PRODUCTS` when the tickets the agent
   * sees belong to more than one product, which only `LINK_BULLETIN` takes (ADR-0173 §5). Nothing is undone: what changed stays changed.
   */
  @Post()
  @HttpCode(200)
  @ApiOk(ticketBulkActionResultsSchema)
  @ApiProblems(401, 422, 500)
  async apply(@Body({ schema: ticketBulkActionRequestSchema }) body: TicketBulkActionRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketBulkActionResults> {
    const results = orProblem(await this.applyBulkAction.execute({ actor, ticketIds: body.ticketIds, action: body.action }));
    return { results: results.map(wireOf) };
  }
}
