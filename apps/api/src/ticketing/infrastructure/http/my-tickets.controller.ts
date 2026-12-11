import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { changeTicketCustomFieldsRequestSchema, customerTicketListSchema, listMyTicketsQuerySchema, ticketCustomFieldsSchema } from '@tasuke/contracts';
import type { ChangeTicketCustomFieldsRequest, TicketCustomFields } from '@tasuke/contracts';
import type { CustomerTicketList, ListMyTicketsQuery as WireListMyTicketsQuery } from '@tasuke/contracts';
import { ContactAuthGuard, CurrentContact, CurrentCustomerTokenData } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { CustomerTokenData } from '../../../contacts/application/ports/customer-token.verifier.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListMyTickets } from '../../application/list-my-tickets.js';
import { ChangeMyTicketCustomFields } from '../../application/change-ticket-custom-fields.js';
import { CUSTOM_FIELDS_422 } from './custom-fields-openapi.js';
import { customerCustomFieldValuesToWire } from './custom-field-values-wire.js';

/** The id of a ticket in a path: any text up to a bound; what is not a ticket's id is "not found". */
const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;

/**
 * "Mis tickets" over HTTP (ADR-0035 section 6): the routes of a customer about themselves, under `/v1/me`. An adapter like the others (golden rule 3): it turns a request into
 * a command with an identified actor and an `Err` into a problem. Only a customer gets in: the guard is `ContactAuthGuard` (the token their product signed and its
 * `product-key`), so an agent's token, an API key and no credentials are all a 401, and what they may see is decided by the use case.
 *
 * It is a route of its own, and not `GET /v1/tickets` answering two shapes, so that the contract of the agents' list does not change (ADR-0016: `/v1` only grows).
 */
@Controller({ path: 'me/tickets', version: '1' })
export class MyTicketsController {
  constructor(
    private readonly listMyTickets: ListMyTickets,
    private readonly changeMyTicketCustomFields: ChangeMyTicketCustomFields,
  ) {}

  /**
   * ADR-0118 §10: the customer who owns the ticket sets values of the custom fields visible to them and not hidden for its topic, or clears them with `null`, with the
   * validations of the opening (a REQUIRED field is never cleared; conditions are evaluated again). Answers the values visible to them after the change. Not a reply:
   * the status and the clocks stay; the assignee is told in the panel. 409 `CUSTOM_FIELDS_NOT_EDITABLE` while the ticket is SOLVED, CLOSED or discarded (it never
   * says which); 422 `CUSTOM_FIELD_NOT_AVAILABLE` / `CUSTOM_FIELD_INVALID` with `customFieldErrors`. 404 for a ticket that is not theirs.
   */
  @Put(':id/custom-fields')
  @UseGuards(ContactAuthGuard)
  @ApiOk(ticketCustomFieldsSchema)
  @ApiProblems(401, 403, 404, 409, 413, 500, 503) // 403: ORIGIN_NOT_ALLOWED, a page of another product's origin (ADR-0044); 404 also a file that is not theirs; 413: the bytes the fields may hold (ADR-0143)
  @ApiResponse(CUSTOM_FIELDS_422)
  async changeCustomFields(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: changeTicketCustomFieldsRequestSchema }) body: ChangeTicketCustomFieldsRequest, @CurrentContact() actor: ContactActor, @CurrentCustomerTokenData() token: CustomerTokenData): Promise<TicketCustomFields> {
    // ADR-0118 §7: a HOST value is checked against the options of the token of this request.
    const { customFields } = orProblem(await this.changeMyTicketCustomFields.execute({ actor, ticketId: path.id, values: body.values, hostOptions: token.fieldOptions }));
    return { customFields: customerCustomFieldValuesToWire(customFields) };
  }

  /**
   * The tickets of the customer in the product of their token, newest first, a page at a time: each as the customer reads a ticket without its messages (id, number, when
   * it was opened and where it came from, no status: conflict C14). The page is a limit of 1 to 100 (25 by default) and the cursor the previous page answered; there are no
   * filters, and a parameter that is not one of those two is a 422. A discarded ticket is in no list. Nothing here knows a rule of the domain.
   */
  @Get()
  @UseGuards(ContactAuthGuard)
  @ApiOk(customerTicketListSchema)
  @ApiProblems(401, 403, 422, 500, 503) // 403: ORIGIN_NOT_ALLOWED, a page of another product's origin (ADR-0044)
  async list(@Query({ schema: listMyTicketsQuerySchema }) query: WireListMyTicketsQuery, @CurrentContact() actor: ContactActor): Promise<CustomerTicketList> {
    const page = orProblem(
      await this.listMyTickets.execute({
        actor,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(({ solvedAt, ...row }) => ({ ...row, createdAt: row.createdAt.toISOString(), ...(solvedAt === undefined ? {} : { solvedAt: solvedAt.toISOString() }) })), nextCursor: page.nextCursor };
  }
}
