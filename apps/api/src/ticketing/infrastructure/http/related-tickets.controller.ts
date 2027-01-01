import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { relatedTicketListSchema, relateTicketRequestSchema, ticketsRelatedSchema, ticketsUnrelatedSchema } from '@tasuke/contracts';
import type { RelatedTicketList, RelateTicketRequest, TicketsRelated, TicketsUnrelated } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListRelatedTickets } from '../../application/list-related-tickets.js';
import { RelateTickets } from '../../application/relate-tickets.js';
import { UnrelateTickets } from '../../application/unrelate-tickets.js';

const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;
const relatedPath = z.object({ id: z.string().min(1).max(100), relatedTicketId: z.string().min(1).max(100) });
type RelatedPath = z.infer<typeof relatedPath>;

/**
 * The tickets related with a ticket without an escalation (ADR-0076 §1): relating, unrelating and the list, for the members of the ticket's owner help desk.
 * Agents only. 404 to whoever does not see a ticket, 403 to whoever sees it without being of its help desk; both tickets are asked.
 */
@Controller({ path: 'tickets', version: '1' })
@UseGuards(AgentAuthGuard)
export class RelatedTicketsController {
  constructor(
    private readonly relateTickets: RelateTickets,
    private readonly unrelateTickets: UnrelateTickets,
    private readonly listRelatedTickets: ListRelatedTickets,
  ) {}

  /** Every ticket related with this one directly, newest relation first (at most 200), CLOSED and discarded ones included. Never the customer's address. */
  @Get(':id/related-tickets')
  @ApiOk(relatedTicketListSchema)
  @ApiProblems(401, 403, 404, 500)
  async list(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<RelatedTicketList> {
    const rows = orProblem(await this.listRelatedTickets.execute({ actor, ticketId: path.id }));
    return {
      items: rows.map((row) => ({
        ...withFrozenMark(row),
        discard: row.discard === null ? null : { reason: row.discard.reason, discardedAt: row.discard.discardedAt.toISOString() },
        relatedAt: row.relatedAt.toISOString(),
      })),
    };
  }

  /**
   * "Relacionar con otro ticket" (ADR-0076 §1): a pair related already answers `related: false` and changes nothing. 409 `TICKET_NOT_RELATABLE` names the reason
   * (`SAME_TICKET`, `OTHER_PRODUCT`, `PENDING_TRIAGE`, `DISCARDED`, `CLOSED`); 409 `RELATION_LIMIT_REACHED` past 200 related tickets on either ticket.
   */
  @Post(':id/related-tickets')
  @HttpCode(200)
  @ApiOk(ticketsRelatedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async relate(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: relateTicketRequestSchema }) body: RelateTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketsRelated> {
    return orProblem(await this.relateTickets.execute({ actor, ticketId: path.id, relatedTicketId: body.relatedTicketId }));
  }

  /** "Desrelacionar" (ADR-0076 §1): a pair that is not related answers `unrelated: false`. It never touches the escalations the tickets are linked to. */
  @Delete(':id/related-tickets/:relatedTicketId')
  @HttpCode(200)
  @ApiOk(ticketsUnrelatedSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async unrelate(@Param({ schema: relatedPath }) path: RelatedPath, @CurrentActor() actor: AgentActorRef): Promise<TicketsUnrelated> {
    return orProblem(await this.unrelateTickets.execute({ actor, ticketId: path.id, relatedTicketId: path.relatedTicketId }));
  }
}
