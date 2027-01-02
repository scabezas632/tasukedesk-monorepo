import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { freezePreviewSchema, frozenContactPageSchema, listFrozenContactsQuerySchema, unfreezeContactRequestSchema } from '@tasuke/contracts';
import type { FreezePreview, FrozenContactPage, ListFrozenContactsQuery, UnfreezeContactRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AcceptTicket, FreezePerson, ListFrozenContacts, PreviewFreeze, StopAcceptingTicket, UnfreezeContact } from '../../application/freezing.js';

/** Any text up to a bound: what is not the id of one of them is "not found" (404). */
const id = z.string().min(1).max(100);
const requestPath = z.object({ id });
type RequestPath = z.infer<typeof requestPath>;
const ticketPath = z.object({ id, ticketId: id });
type TicketPath = z.infer<typeof ticketPath>;
const contactPath = z.object({ contactId: id });
type ContactPath = z.infer<typeof contactPath>;

/**
 * To freeze the data of who asks for it, and to unfreeze them (ADR-0191 §5). Only the «Responsable de privacidad» gets in. Its answers name people and carry the subjects of their
 * tickets, so none is cached, and nothing in this file logs.
 */
@Controller({ path: 'privacy', version: '1' })
@UseGuards(AgentAuthGuard)
export class FreezesController {
  constructor(
    private readonly previewFreeze: PreviewFreeze,
    private readonly freezePerson: FreezePerson,
    private readonly acceptTicket: AcceptTicket,
    private readonly stopAccepting: StopAcceptingTicket,
    private readonly listFrozen: ListFrozenContacts,
    private readonly unfreezeContact: UnfreezeContact,
  ) {}

  /** What would be frozen now, and the open tickets to ask the person about. 409 `PERSONAL_DATA_REQUEST_NOT_FREEZE` for another kind of request, as in every route of a freeze. */
  @Get('requests/:id/freeze')
  @Header('Cache-Control', 'no-store')
  @ApiOk(freezePreviewSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async preview(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<FreezePreview> {
    const { contacts, open, counts } = orProblem(await this.previewFreeze.execute({ actor, requestId: path.id }));
    return { contacts: [...contacts], open: open.map((ticket) => ({ ...ticket, openedAt: ticket.openedAt.toISOString() })), counts };
  }

  /**
   * From now on only the officer reads the data of the person, and nobody uses them. The open tickets that the person accepted go on, and are frozen when they end. 409
   * `PERSONAL_DATA_IDENTITY_NOT_CHECKED` and `PERSONAL_DATA_PERSON_NOT_MARKED` before both are written down. Said again, it changes nothing.
   */
  @Post('requests/:id/freeze')
  @HttpCode(204)
  @ApiNoContent({ description: 'The data are frozen' })
  @ApiProblems(401, 403, 404, 409, 500)
  async freeze(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.freezePerson.execute({ actor, requestId: path.id }));
  }

  /** The person accepts that this ticket goes on, also once their data are frozen. 422 for one that is not theirs or has ended. */
  @Put('requests/:id/accepted-tickets/:ticketId')
  @ApiNoContent({ description: 'The ticket goes on' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async accept(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.acceptTicket.execute({ actor, requestId: path.id, ticketId: path.ticketId }));
  }

  /** The person does not accept it any more. When their data are frozen already, so is the ticket from now on. */
  @Delete('requests/:id/accepted-tickets/:ticketId')
  @HttpCode(204)
  @ApiNoContent({ description: 'The ticket does not go on' })
  @ApiProblems(401, 403, 404, 409, 500)
  async doNotAccept(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.stopAccepting.execute({ actor, requestId: path.id, ticketId: path.ticketId }));
  }

  /** Who has their data frozen, the latest first. A page at a time. */
  @Get('frozen-contacts')
  @Header('Cache-Control', 'no-store')
  @ApiOk(frozenContactPageSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listFrozenContactsQuerySchema }) query: ListFrozenContactsQuery, @CurrentActor() actor: AgentActorRef): Promise<FrozenContactPage> {
    const { items, nextCursor } = orProblem(await this.listFrozen.execute({ actor, ...query }));
    return { items: items.map((contact) => ({ ...contact, frozenAt: contact.frozenAt.toISOString() })), nextCursor };
  }

  /** Everything of the contact is as it was. The officer says that the person was told before (GDPR, art. 18.3). 404 `FROZEN_CONTACT_NOT_FOUND` for one that is not frozen. */
  @Post('frozen-contacts/:contactId/unfreeze')
  @HttpCode(204)
  @ApiNoContent({ description: 'The data are not frozen any more' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async unfreeze(@Param({ schema: contactPath }) path: ContactPath, @Body({ schema: unfreezeContactRequestSchema }) body: UnfreezeContactRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.unfreezeContact.execute({ actor, contactId: path.contactId, personTold: body.personTold }));
  }
}
