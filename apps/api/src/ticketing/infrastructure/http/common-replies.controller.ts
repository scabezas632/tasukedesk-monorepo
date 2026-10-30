import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { commonReplySchema, commonReplySentSchema, sendCommonReplyRequestSchema } from '@tasuke/contracts';
import type { CommonReply as CommonReplyWire, CommonReplySent, SendCommonReplyRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CancelCommonReply } from '../../application/cancel-common-reply.js';
import { GetCommonReply } from '../../application/get-common-reply.js';
import type { CommonReplyView } from '../../application/get-common-reply.js';
import { SendCommonReply } from '../../application/send-common-reply.js';

const recordPath = z.object({ id: z.string().min(1).max(100) });
type RecordPath = z.infer<typeof recordPath>;

/** The wire shape of a common reply: instants as ISO text. A response schema is an allowlist, so nothing else leaves. */
const wireOf = (view: CommonReplyView): CommonReplyWire => ({
  id: view.id,
  status: view.status,
  group: view.group,
  authorId: view.authorId,
  body: view.body,
  bodyFormat: view.bodyFormat,
  attachmentIds: [...view.attachmentIds],
  requestedAt: view.requestedAt.toISOString(),
  sendAt: view.sendAt === null ? null : view.sendAt.toISOString(),
  tickets: view.tickets.map((ticket) => ({ ...ticket })),
});

/**
 * The common reply (ADR-0076 §3-7): one text for a group of tickets, sent as one reply per ticket by a scheduler task, with one undo for the whole send. Agents of
 * the help desk that owns the tickets only (golden rule 1): 404 to whoever does not see the group, 403 to whoever sees it without being of the help desk; only
 * the author undoes it.
 */
@Controller({ path: 'common-replies', version: '1' })
@UseGuards(AgentAuthGuard)
export class CommonRepliesController {
  constructor(
    private readonly sendCommonReply: SendCommonReply,
    private readonly getCommonReply: GetCommonReply,
    private readonly cancelCommonReply: CancelCommonReply,
  ) {}

  /**
   * «Responder a los relacionados» / «Responder a todos los tickets»: records the request and answers at once; the replies are written in the background and all
   * leave together at the end of one undo window (`GET` tells when). 409 `COMMON_REPLY_TICKETS_REFUSED` names the reason (`NOT_IN_GROUP`, `CLOSED`, ...).
   * The text is markdown of the subset (ADR-0087): 422 `INVALID_MESSAGE_MARKDOWN` names the rule it broke, checked here, never first when a ticket's reply is.
   */
  @Post()
  @ApiOk(commonReplySentSchema, { status: 201 })
  @ApiProblems(401, 403, 404, 409, 413, 422, 500)
  async send(@Body({ schema: sendCommonReplyRequestSchema }) body: SendCommonReplyRequest, @CurrentActor() actor: AgentActorRef): Promise<CommonReplySent> {
    const { commonReplyId } = orProblem(
      await this.sendCommonReply.execute({
        actor,
        group: body.group,
        ticketIds: body.ticketIds,
        body: body.body,
        bodyFormat: 'MARKDOWN', // ADR-0087 §3: what an agent writes through the API is markdown of the subset
        ...(body.attachmentIds === undefined ? {} : { attachmentIds: body.attachmentIds }),
      }),
    );
    return { id: commonReplyId };
  }

  /** The progress and the result of each ticket (prepared, sent, left out with its reason, cancelled), and the instant every reply leaves. */
  @Get(':id')
  @ApiOk(commonReplySchema)
  @ApiProblems(401, 404, 500)
  async get(@Param({ schema: recordPath }) path: RecordPath, @CurrentActor() actor: AgentActorRef): Promise<CommonReplyWire> {
    return wireOf(orProblem(await this.getCommonReply.execute({ actor, commonReplyId: path.id })));
  }

  /** The one «Deshacer»: every reply that has not left is cancelled; one that already left is reported `SENT`. Idempotent. */
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOk(commonReplySchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async cancel(@Param({ schema: recordPath }) path: RecordPath, @CurrentActor() actor: AgentActorRef): Promise<CommonReplyWire> {
    return wireOf(orProblem(await this.cancelCommonReply.execute({ actor, commonReplyId: path.id })));
  }
}
