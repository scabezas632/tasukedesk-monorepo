import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { replyCancelledSchema, replyRequestSchema, replyScheduledSchema } from '@tasuke/contracts';
import type { ReplyCancelled, ReplyRequest, ReplyScheduled } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CancelReplyDelivery } from '../../application/cancel-reply-delivery.js';
import { ReplyToCustomer } from '../../application/reply-to-customer.js';
import { ResendReply } from '../../application/resend-reply.js';

/** The id of a ticket in a path: any text up to a bound; what is not a ticket's id is "not found". */
const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;
/** The ids of a ticket and of one of its replies in a path, bounded the same way. */
const replyPath = z.object({ id: z.string().min(1).max(100), messageId: z.string().min(1).max(100) });
type ReplyPath = z.infer<typeof replyPath>;

/**
 * Replies to the customer over HTTP (ADR-0008, ADR-0037: the panel is a full workspace, ADR-0048 §8-9). Agents only; the use cases authorize (golden rule 1:
 * the owner help desk team, whatever the role). The body is the text only: the visibility is the route's, the author is who calls and the signature is the
 * product's, so a body that names any of them is a 422.
 */
@Controller({ path: 'tickets', version: '1' })
@UseGuards(AgentAuthGuard)
export class RepliesController {
  constructor(
    private readonly replyToCustomer: ReplyToCustomer,
    private readonly cancelReplyDelivery: CancelReplyDelivery,
    private readonly resendReply: ResendReply,
  ) {}

  /**
   * A member of the ticket's owner help desk team replies to the customer, with the files they uploaded for it (ADR-0049: at most 10 and 18 MB together by
   * default, 422 `TOO_MANY_ATTACHMENTS` / 413 `ATTACHMENT_TOO_LARGE`): 201 with the reply and when it leaves (the end of the undo window). Marked «Esperar
   * respuesta del cliente» (`awaitCustomerReply`, ADR-0058 §3) on a ticket without open escalations: 409 `REPLY_MARK_NOT_APPLICABLE`. ADR-0141 §3, §5: `cc` (what the reply adds
   * to and removes from the ticket's copy, applied when it is delivered) and `includeConversation` are kept with the reply; on a ticket that is not an e-mail one 409
   * `TICKET_HAS_NO_EMAIL_CONVERSATION`; 422 `PARTICIPANT_IS_CONTACT`, `PARTICIPANT_IS_SUPPORT_MAILBOX`, `INVALID_PARTICIPANT_ADDRESS` or `PARTICIPANT_LIMIT_REACHED`.
   * ADR-0145 §8: `requestMissingFields` adds to the e-mail the link where the customer completes the missing fields: the same 409 on a ticket that is not an e-mail one, and
   * 409 `FIELD_REQUEST_LINK_UNAVAILABLE` on an installation that cannot sign it.
   */
  @Post(':id/replies')
  @ApiOk(replyScheduledSchema, { status: 201 })
  @ApiProblems(401, 403, 404, 409, 413, 422, 500)
  async create(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: replyRequestSchema }) body: ReplyRequest, @CurrentActor() actor: AgentActorRef): Promise<ReplyScheduled> {
    const { messageId, sendAt } = orProblem(
      await this.replyToCustomer.execute({
        actor,
        ticketId: path.id,
        body: body.body,
        bodyFormat: 'MARKDOWN', // ADR-0087 §3: what an agent writes through the API is the subset
        ...(body.attachmentIds === undefined ? {} : { attachmentIds: body.attachmentIds }),
        ...(body.awaitCustomerReply === undefined ? {} : { awaitCustomerReply: body.awaitCustomerReply }),
        ...(body.cc === undefined ? {} : { cc: body.cc }), // ADR-0141 §3
        ...(body.includeConversation === undefined ? {} : { includeConversation: body.includeConversation }), // ADR-0141 §5
        ...(body.requestMissingFields === undefined ? {} : { requestMissingFields: body.requestMissingFields }), // ADR-0145 §8
      }),
    );
    return { id: messageId, sendAt: sendAt.toISOString() };
  }

  /**
   * The undo: the author cancels a reply while it is SCHEDULED, and gets its text back to edit, with its files pending again (ADR-0087), and the copy changes (`cc`) and the
   * conversation mark (`includeConversation`) it carried, when it carried any (ADR-0141 §3); the ticket's copy was never changed by it.
   */
  @Post(':id/replies/:messageId/cancel')
  @HttpCode(200)
  @ApiOk(replyCancelledSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async cancel(@Param({ schema: replyPath }) path: ReplyPath, @CurrentActor() actor: AgentActorRef): Promise<ReplyCancelled> {
    const { messageId, body, bodyFormat, attachments, copyChange, includeConversation, requestMissingFields } = orProblem(await this.cancelReplyDelivery.execute({ actor, ticketId: path.id, messageId: path.messageId }));
    return {
      id: messageId,
      body,
      bodyFormat,
      attachments: attachments.map((file) => ({ ...file, expiredAt: file.expiredAt === null ? null : file.expiredAt.toISOString() })),
      // ADR-0141 §3, §5: what the reply asked of the copy comes back with the text, so the composer restores it; absent for a reply that asked nothing.
      ...(copyChange.add.length === 0 && copyChange.remove.length === 0 ? {} : { cc: { add: [...copyChange.add], remove: [...copyChange.remove] } }),
      ...(includeConversation ? { includeConversation: true } : {}),
      ...(requestMissingFields ? { requestMissingFields: true } : {}),
    };
  }

  /** «Reenviar» (ADR-0048 §9): a member of the owner team sends a FAILED reply again, at once. */
  @Post(':id/replies/:messageId/resend')
  @HttpCode(200)
  @ApiOk(replyScheduledSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async resend(@Param({ schema: replyPath }) path: ReplyPath, @CurrentActor() actor: AgentActorRef): Promise<ReplyScheduled> {
    const { messageId, sendAt } = orProblem(await this.resendReply.execute({ actor, ticketId: path.id, messageId: path.messageId }));
    return { id: messageId, sendAt: sendAt.toISOString() };
  }
}
