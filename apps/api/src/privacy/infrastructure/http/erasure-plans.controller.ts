import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { confirmErasureRequestSchema, erasurePreviewSchema, externalDestinationSchema, findPersonRequestSchema, foundPersonSchema, keepTicketRequestSchema, markPersonRequestSchema } from '@tasuke/contracts';
import type { ConfirmErasureRequest, ErasurePreview, FindPersonRequest, FoundPerson, KeepTicketRequest, MarkPersonRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { EraseText, KeepTicket, LeaveText, MarkPerson, StopKeepingTicket } from '../../application/erasure-planning.js';
import { PreviewErasure } from '../../application/erasure-preview.js';
import { CancelErasure, ConfirmErasure, RetryErasure, SettleExternalCopies } from '../../application/erasure-running.js';
import { RetryExternalCopies } from '../../application/external-copies-removing.js';
import { FindPerson } from '../../application/person-search.js';

const anId = z.string().min(1).max(100);
const requestPath = z.object({ id: anId });
type RequestPath = z.infer<typeof requestPath>;
const ticketPath = z.object({ id: anId, ticketId: anId });
type TicketPath = z.infer<typeof ticketPath>;
const textPath = z.object({ id: anId, textId: anId });
type TextPath = z.infer<typeof textPath>;
const destinationPath = z.object({ id: anId, destination: externalDestinationSchema });
type DestinationPath = z.infer<typeof destinationPath>;

/**
 * What an erasure would take, and its confirmation (ADR-0191 §1, §4). Only the «Responsable de privacidad» gets in; the use case decides (golden rule 9). Its answers name
 * people, so none is cached, a name or an address is never in a path or a query, and nothing in this file logs. Nothing here erases:
 * the scheduler does, a day after the confirmation.
 */
@Controller({ path: 'privacy/requests', version: '1' })
@UseGuards(AgentAuthGuard)
export class ErasurePlansController {
  constructor(
    private readonly findPerson: FindPerson,
    private readonly markPerson: MarkPerson,
    private readonly keepTicket: KeepTicket,
    private readonly stopKeepingTicket: StopKeepingTicket,
    private readonly eraseText: EraseText,
    private readonly leaveText: LeaveText,
    private readonly previewErasure: PreviewErasure,
    private readonly confirmErasure: ConfirmErasure,
    private readonly cancelErasure: CancelErasure,
    private readonly retryErasure: RetryErasure,
    private readonly settleExternal: SettleExternalCopies,
    private readonly retryExternal: RetryExternalCopies,
  ) {}

  /** The contacts that may be the person, by address and by name. It is a POST so that neither is in an address; it writes nothing. */
  @Post(':id/person-search')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(foundPersonSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async find(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: findPersonRequestSchema }) body: FindPersonRequest, @CurrentActor() actor: AgentActorRef): Promise<FoundPerson> {
    const { contacts, more, copy } = orProblem(await this.findPerson.execute({ actor, requestId: path.id, text: body.text }));
    return { contacts: [...contacts], more, copy };
  }

  /**
   * Who the person is, in place of what was marked before: for an erasure, to see their data or take them away (§3), whose file is discarded, or to freeze or
   * correct them (§5), without addresses in copy. 409 `PERSONAL_DATA_REQUEST_NOT_ERASURE` for another kind of request, as in every route of a plan.
   */
  @Put(':id/person')
  @ApiNoContent({ description: 'The person is as sent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async mark(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: markPersonRequestSchema }) body: MarkPersonRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.markPerson.execute({ actor, requestId: path.id, ...body }));
  }

  /** What would be erased, counted now: it changes while the tickets do. */
  @Get(':id/erasure')
  @Header('Cache-Control', 'no-store')
  @ApiOk(erasurePreviewSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async preview(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<ErasurePreview> {
    const { contacts, copyAddresses, tickets, inCopy, mentions, moreMentions, external, counts, blocked } = orProblem(await this.previewErasure.execute({ actor, requestId: path.id }));
    return {
      contacts: [...contacts],
      copyAddresses: [...copyAddresses],
      tickets: tickets.map((ticket) => ({ ...ticket, openedAt: ticket.openedAt.toISOString() })),
      inCopy: [...inCopy],
      mentions: mentions.map((mention) => ({ ...mention, writtenAt: mention.writtenAt.toISOString() })),
      moreMentions,
      counts,
      external: [...external],
      blocked,
    };
  }

  /** Leaves one ticket out, with the reason of the law. 422 for a ticket the erasure would not take. */
  @Put(':id/kept-tickets/:ticketId')
  @ApiNoContent({ description: 'The ticket stays' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async keep(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: keepTicketRequestSchema }) body: KeepTicketRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.keepTicket.execute({ actor, requestId: path.id, ticketId: path.ticketId, reason: body.reason }));
  }

  /** The ticket is erased with the others. Asking it twice changes nothing. */
  @Delete(':id/kept-tickets/:ticketId')
  @ApiNoContent({ description: 'The ticket is not left out' })
  @ApiProblems(401, 403, 404, 409, 500)
  async stopKeeping(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.stopKeepingTicket.execute({ actor, requestId: path.id, ticketId: path.ticketId }));
  }

  /** Erases also a text that somebody else wrote: a message, a note or the subject of a ticket. 422 for one the preview does not list. */
  @Put(':id/chosen-texts/:textId')
  @ApiNoContent({ description: 'The text is erased with the rest' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async chooseText(@Param({ schema: textPath }) path: TextPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.eraseText.execute({ actor, requestId: path.id, textId: path.textId }));
  }

  /** The text stays. Asking it twice changes nothing. */
  @Delete(':id/chosen-texts/:textId')
  @ApiNoContent({ description: 'The text stays' })
  @ApiProblems(401, 403, 404, 409, 500)
  async leave(@Param({ schema: textPath }) path: TextPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.leaveText.execute({ actor, requestId: path.id, textId: path.textId }));
  }

  /**
   * Starts a day later. 409 `PERSONAL_DATA_ERASURE_BLOCKED` while a ticket of the person is open, and 422 when the number is not the one of the request. From here on what it
   * takes does not change: 409 `PERSONAL_DATA_ERASURE_CONFIRMED`.
   */
  @Post(':id/erasure/confirmation')
  @HttpCode(204)
  @ApiNoContent({ description: 'The erasure starts in 24 hours' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async confirm(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: confirmErasureRequestSchema }) body: ConfirmErasureRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.confirmErasure.execute({ actor, requestId: path.id, number: body.number, issues: body.issues }));
  }

  /** Until it starts; then 409 `PERSONAL_DATA_ERASURE_STARTED`. Asking it twice changes nothing. */
  @Delete(':id/erasure/confirmation')
  @ApiNoContent({ description: 'Nothing will be erased' })
  @ApiProblems(401, 403, 404, 409, 500)
  async cancel(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.cancelErasure.execute({ actor, requestId: path.id }));
  }

  /** Goes on with an erasure that stopped, from the step it stopped at. */
  @Post(':id/erasure/retry')
  @HttpCode(204)
  @ApiNoContent({ description: 'It is tried again now' })
  @ApiProblems(401, 403, 404, 409, 500)
  async retry(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.retryErasure.execute({ actor, requestId: path.id }));
  }

  /**
   * Somebody erased, in that destination, what is copied there and Tasuke Desk could not remove. The request is not answered before (409 `PERSONAL_DATA_EXTERNAL_COPIES_PENDING`),
   * and the same says that Tasuke Desk still has to remove another there. 422 for a destination without copies.
   */
  @Put(':id/external-copies/:destination')
  @ApiNoContent({ description: 'It is erased there' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async erasedOutside(@Param({ schema: destinationPath }) path: DestinationPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.settleExternal.execute({ actor, requestId: path.id, destination: path.destination, erased: true }));
  }

  /** Tries again what could not be removed there: they connected it again, or erased what people wrote beside it. What nobody knows how to find is not tried. */
  @Post(':id/external-copies/:destination/retry')
  @HttpCode(204)
  @ApiNoContent({ description: 'It is tried again now' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async retryOutside(@Param({ schema: destinationPath }) path: DestinationPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.retryExternal.execute({ actor, requestId: path.id, destination: path.destination }));
  }

  /** It was a mistake: it is still there. */
  @Delete(':id/external-copies/:destination')
  @ApiNoContent({ description: 'It is pending again' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async pendingOutside(@Param({ schema: destinationPath }) path: DestinationPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.settleExternal.execute({ actor, requestId: path.id, destination: path.destination, erased: false }));
  }
}
