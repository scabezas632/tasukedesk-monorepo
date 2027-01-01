import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { listTriageTicketsQuerySchema, triagedTicketSchema, triageProductListSchema, triageSummarySchema, triageTicketListSchema, triageTicketRequestSchema, triageTicketViewSchema } from '@tasuke/contracts';
import type { ListTriageTicketsQuery, TriagedTicket, TriageProductList, TriageSummary, TriageTicketList, TriageTicketRequest, TriageTicketView } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetTriageSummary } from '../../application/get-triage-summary.js';
import { GetTriageTicket } from '../../application/get-triage-ticket.js';
import { ListTriageProducts } from '../../application/list-triage-products.js';
import { ListTriageTickets } from '../../application/list-triage-tickets.js';
import { TriageTicket } from '../../application/triage-ticket.js';

/** The id of a ticket in a path: any text up to a bound; what is not a ticket's id is "not found", the same as an id that does not exist. */
const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;

/**
 * The triage queue over HTTP (ADR-0018, ADR-0030 §5): an adapter that turns a request into a query with an identified actor (golden rule 3) and an `Err` into a
 * problem. Agents only (a Tasuke access token); who works the queue is the use cases' to decide (golden rule 9). Routes of their own under `/v1/triage`, so the
 * agents' list and view of a product ticket keep their contracts (ADR-0016: `/v1` only grows): a ticket without a product has no status or owner team to show.
 */
@Controller({ path: 'triage', version: '1' })
export class TriageController {
  constructor(
    private readonly getTriageSummary: GetTriageSummary,
    private readonly listTriageTickets: ListTriageTickets,
    private readonly getTriageTicket: GetTriageTicket,
    private readonly listTriageProducts: ListTriageProducts,
    private readonly triageTicket: TriageTicket,
  ) {}

  /** For any agent: whether the organization has a triage team, whether this agent works the queue, and how many tickets wait (members only). */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(triageSummarySchema)
  @ApiProblems(401, 403, 500)
  async summary(@CurrentActor() actor: AgentActorRef): Promise<TriageSummary> {
    return orProblem(await this.getTriageSummary.execute({ actor }));
  }

  /** The queue, URGENT first and then the longest wait, a page at a time (1 to 100, 25 by default). The triage team only: anybody else is 403 `TRIAGE_NOT_ALLOWED`. */
  @Get('tickets')
  @UseGuards(AgentAuthGuard)
  @ApiOk(triageTicketListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listTriageTicketsQuerySchema }) query: ListTriageTicketsQuery, @CurrentActor() actor: AgentActorRef): Promise<TriageTicketList> {
    const page = orProblem(
      await this.listTriageTickets.execute({ actor, ...(query.limit === undefined ? {} : { limit: query.limit }), ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }),
    );
    return { items: page.items.map((row) => ({ ...withFrozenMark(row), contact: { ...row.contact }, createdAt: row.createdAt.toISOString(), lastMessageAt: row.lastMessageAt.toISOString() })), nextCursor: page.nextCursor };
  }

  /** A ticket of the queue (or discarded from it) with its messages, for the triage team; anybody else, and a ticket that has a product, get a 404. */
  @Get('tickets/:id')
  @UseGuards(AgentAuthGuard)
  @ApiOk(triageTicketViewSchema)
  @ApiProblems(401, 404, 500)
  async get(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TriageTicketView> {
    const view = orProblem(await this.getTriageTicket.execute({ actor, ticketId: path.id }));
    return {
      ...withFrozenMark(view),
      contact: { ...view.contact },
      createdAt: view.createdAt.toISOString(),
      lastMessageAt: view.lastMessageAt.toISOString(),
      discard: view.discard === null ? null : { reason: view.discard.reason, discardedAt: view.discard.discardedAt.toISOString() },
      messages: view.messages.map((m) => ({ ...m, author: { ...m.author }, tables: m.tables.map((table) => ({ ...table })), createdAt: m.createdAt.toISOString() })),
    };
  }

  /** The products a ticket in triage can be classified into (the ones that take tickets), by name. The triage team only. */
  @Get('products')
  @UseGuards(AgentAuthGuard)
  @ApiOk(triageProductListSchema)
  @ApiProblems(401, 403, 500)
  async products(@CurrentActor() actor: AgentActorRef): Promise<TriageProductList> {
    const products = orProblem(await this.listTriageProducts.execute({ actor }));
    return { items: products.map((p) => ({ id: p.productId, name: p.name, prefix: p.prefix })) };
  }

  /**
   * `TriageTicket` (ADR-0018): the triage team gives a ticket in triage its product (any that takes tickets: 409 `PRODUCT_NOT_ACCEPTING_TICKETS` otherwise), and with it
   * its owner help desk and the product's default NEW status. Its `TRI-` number stays and nothing is sent to the customer. The same product again answers the same; another
   * one is 409 `TICKET_NOT_IN_TRIAGE`. A ticket that changed since the version named is 409 `CONCURRENT_MODIFICATION`. Anybody else gets a 404.
   */
  @Post('tickets/:id/classification')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(triagedTicketSchema, { description: 'The ticket belongs to the product now' })
  @ApiProblems(401, 404, 409, 422, 500)
  async classify(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: triageTicketRequestSchema }) body: TriageTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<TriagedTicket> {
    const { ticketId, ...rest } = orProblem(
      await this.triageTicket.execute({ actor, ticketId: path.id, productId: body.productId, ...(body.expectedVersion === undefined ? {} : { expectedVersion: body.expectedVersion }) }),
    );
    return { id: ticketId, ...rest };
  }
}
