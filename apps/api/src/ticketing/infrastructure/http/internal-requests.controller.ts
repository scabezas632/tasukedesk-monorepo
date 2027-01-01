import { Readable } from 'node:stream';
import { Body, Controller, Get, Param, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { internalRequestMessageAddedSchema, openInternalRequestRequestSchema, replyToInternalRequestRequestSchema, ticketDependencyListSchema, ticketDependencyOriginSchema, ticketOpenedSchema } from '@tasuke/contracts';
import type { InternalRequestMessageAdded, OpenInternalRequestRequest, ReplyToInternalRequestRequest, TicketDependencyList, TicketDependencyOrigin, TicketOpened } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetTicketDependencyOrigin } from '../../application/get-ticket-dependency-origin.js';
import { ListTicketDependencies } from '../../application/list-ticket-dependencies.js';
import { OpenInternalRequest } from '../../application/open-internal-request.js';
import { OpenInternalRequestAttachment } from '../../application/open-internal-request-attachment.js';
import { ReplyToInternalRequest } from '../../application/reply-to-internal-request.js';
import { contentDisposition } from './content-disposition.js';

const ticketPath = z.object({ id: z.string().min(1).max(100) });
type TicketPath = z.infer<typeof ticketPath>;
const dependencyPath = z.object({ id: z.string().min(1).max(100), dependentTicketId: z.string().min(1).max(100) });
type DependencyPath = z.infer<typeof dependencyPath>;
const dependencyFilePath = dependencyPath.extend({ attachmentId: z.string().min(1).max(100) });
type DependencyFilePath = z.infer<typeof dependencyFilePath>;
/** `inline` asks to show a raster image (the preview of the panel); anything else, and any other file, is a download. STRICT: nothing else rides along. */
const downloadQuery = z.strictObject({ disposition: z.enum(['attachment', 'inline']).optional() });
type DownloadQuery = z.infer<typeof downloadQuery>;

/** The part of the platform's response a download writes its headers to; the body is the stream. */
interface HeaderSink {
  setHeader(name: string, value: string): void;
}

/**
 * Internal requests to another product (ADR-0110 §2, §7). Agents only: the guard authenticates, and the use case decides who reads the origin ticket (404 to
 * whoever does not) and which products are targets.
 */
@Controller({ path: 'tickets', version: '1' })
@UseGuards(AgentAuthGuard)
export class InternalRequestsController {
  constructor(
    private readonly openInternalRequest: OpenInternalRequest,
    private readonly listTicketDependencies: ListTicketDependencies,
    private readonly replyToInternalRequest: ReplyToInternalRequest,
    private readonly getTicketDependencyOrigin: GetTicketDependencyOrigin,
    private readonly openInternalRequestAttachment: OpenInternalRequestAttachment,
  ) {}

  /**
   * «Abrir solicitud a otro producto»: opens a ticket (`source: INTERNAL`) in a product that receives internal requests, with the agent's contact as its requester and
   * the description as its first message, and records that this ticket depends on it. The new ticket takes copies of this ticket's public conversation and of
   * the agent notes named in `noteIds` (ADR-0125 §1), never its customer as contact. 201 answers the id and the number of the new ticket. 422
   * `INTERNAL_REQUEST_TARGET_NOT_AVAILABLE` for a target that does not receive them, is this ticket's own product, is inactive or does not exist; 422
   * `TOPIC_NOT_AVAILABLE` for a topic that is not an active topic of the target; 422 `VALIDATION_FAILED` (an `errors[]` entry for `noteIds`, no id repeated) for a note that is
   * not an agent's note of this ticket; 409 `TICKET_NOT_MODIFIABLE` for a CLOSED, discarded or triage ticket.
   */
  @Post(':id/internal-requests')
  @ApiOk(ticketOpenedSchema, { status: 201, description: 'The ticket was opened in the target product' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async open(@Param({ schema: ticketPath }) path: TicketPath, @Body({ schema: openInternalRequestRequestSchema }) body: OpenInternalRequestRequest, @CurrentActor() actor: AgentActorRef): Promise<TicketOpened> {
    const opened = orProblem(
      await this.openInternalRequest.execute({
        actor,
        originTicketId: path.id,
        targetProductId: body.targetProductId,
        subject: body.subject,
        description: body.description,
        ...(body.topicId === undefined ? {} : { topicId: body.topicId }),
        ...(body.noteIds === undefined ? {} : { noteIds: body.noteIds }),
      }),
    );
    return { id: opened.ticketId, number: opened.number };
  }

  /**
   * The tickets of other products this ticket depends on (ADR-0110 §4, §5), for every agent who reads it, with or without a role in those products: number,
   * product, status by category, dates, the interlocutor now and whether the caller is it (`canReply`), and the dependent ticket's PUBLIC conversation (its latest
   * messages; never an internal note nor a copy of this ticket's conversation, and of the other product's replies only those SENT). 404 to whoever does not read this ticket.
   */
  @Get(':id/dependencies')
  @ApiOk(ticketDependencyListSchema)
  @ApiProblems(401, 403, 404, 500)
  async dependencies(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketDependencyList> {
    const { items } = orProblem(await this.listTicketDependencies.execute({ actor, ticketId: path.id }));
    return {
      items: items.map((item) => ({
        ...withFrozenMark(item),
        openedAt: item.openedAt.toISOString(),
        resolvedAt: item.resolvedAt === null ? null : item.resolvedAt.toISOString(),
        messages: item.messages.map((message) => ({
          ...message,
          createdAt: message.createdAt.toISOString(),
          attachments: message.attachments.map((file) => ({ ...file, expiredAt: file.expiredAt === null ? null : file.expiredAt.toISOString() })),
        })),
      })),
    };
  }

  /**
   * «Mensaje a TI» (ADR-0110 §5): the interlocutor writes to the other product; the message is added to the dependent ticket as its requester's, signed by the
   * agent, and a ticket that waited for the requester goes back to work. Never to the customer of this ticket (golden rule 1). 201 answers the message id. 403
   * `INTERNAL_REQUEST_REPLY_NOT_ALLOWED` to any other reader of this ticket; 404 for a ticket that is not a dependency of this one; 409 `TICKET_NOT_MODIFIABLE`
   * for a CLOSED or discarded dependent ticket.
   */
  @Post(':id/dependencies/:dependentTicketId/messages')
  @ApiOk(internalRequestMessageAddedSchema, { status: 201, description: 'The message was added to the dependent ticket' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async reply(@Param({ schema: dependencyPath }) path: DependencyPath, @Body({ schema: replyToInternalRequestRequestSchema }) body: ReplyToInternalRequestRequest, @CurrentActor() actor: AgentActorRef): Promise<InternalRequestMessageAdded> {
    return orProblem(await this.replyToInternalRequest.execute({ actor, originTicketId: path.id, dependentTicketId: path.dependentTicketId, body: body.body }));
  }

  /**
   * Where a ticket an internal request opened was born (ADR-0110 §2, §4), for whoever reads it: the origin ticket's number and product and the interlocutor, and
   * the origin ticket itself only for whoever also reads it. `origin.ended` (ADR-0154 §2) tells everyone who reads this ticket whether the origin ticket was
   * solved, closed or discarded and since when, from its state now (`null` while it has not ended). `origin: null` for any other ticket. 404 to whoever does not
   * read this ticket.
   */
  @Get(':id/dependency-origin')
  @ApiOk(ticketDependencyOriginSchema)
  @ApiProblems(401, 403, 404, 500)
  async dependencyOrigin(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketDependencyOrigin> {
    const { origin } = orProblem(await this.getTicketDependencyOrigin.execute({ actor, ticketId: path.id }));
    if (origin === null) return { origin: null };
    return { origin: { ...origin, ticket: origin.ticket === null ? null : withFrozenMark(origin.ticket), ended: origin.ended === null ? null : { state: origin.ended.state, at: origin.ended.at.toISOString() } } };
  }

  /**
   * A file of the conversation of a request (ADR-0110 §5), for every agent who reads this ticket, with or without a role in the other product: only a file of a
   * message `GET :id/dependencies` shows (PUBLIC, of the other product's replies only those SENT, never a copy of this ticket's conversation), never a derived
   * one. Streamed with the headers of every download (ADR-0049 §4): `Content-Disposition: attachment` (`inline` only for a raster image asked for with
   * `disposition=inline`), `nosniff`, `CSP: sandbox` and `Cache-Control: private, no-store`. 404 to whoever does not read this ticket, for a ticket that is not
   * a dependency of it and for any other file; 409 while the scanner holds it back; 410 once its retention ran out.
   */
  @Get(':id/dependencies/:dependentTicketId/attachments/:attachmentId')
  @ApiResponse({ status: 200, description: 'The bytes of the file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 409, 410, 422, 500)
  async attachment(
    @Param({ schema: dependencyFilePath }) path: DependencyFilePath,
    @Query({ schema: downloadQuery }) query: DownloadQuery,
    @CurrentActor() actor: AgentActorRef,
    @Res({ passthrough: true }) response: HeaderSink,
  ): Promise<StreamableFile> {
    const file = orProblem(await this.openInternalRequestAttachment.execute({ actor, originTicketId: path.id, dependentTicketId: path.dependentTicketId, attachmentId: path.attachmentId }));
    const inline = query.disposition === 'inline' && file.inlinable;
    response.setHeader('Content-Type', inline ? file.contentType : 'application/octet-stream');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', file.filename));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Readable.from(file.content));
  }
}
