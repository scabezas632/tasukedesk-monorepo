import { Readable } from 'node:stream';
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import {
  cannedResponseAttachmentSchema,
  cannedResponseCreatedSchema,
  cannedResponseHistorySchema,
  cannedResponseListSchema,
  createCannedResponseRequestSchema,
  listCannedResponsesQuerySchema,
  listOfferedCannedResponsesQuerySchema,
  offeredCannedResponseListSchema,
  renderCannedResponseRequestSchema,
  renderedCannedResponseSchema,
  updateCannedResponseRequestSchema,
} from '@tasuke/contracts';
import type {
  CannedResponseAttachment,
  CannedResponseCreated,
  CannedResponseHistory,
  CannedResponseList,
  CreateCannedResponseRequest,
  ListCannedResponsesQuery,
  ListOfferedCannedResponsesQuery,
  OfferedCannedResponseList,
  RenderCannedResponseRequest,
  RenderedCannedResponse,
  UpdateCannedResponseRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { ActorSummary } from '../../../shared/kernel/actor-ref.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AttachmentUploadInterceptor, UPLOAD_FIELD } from '../../../ticketing/infrastructure/http/attachment-upload.interceptor.js';
import type { UploadedFilePart } from '../../../ticketing/infrastructure/http/attachment-upload.interceptor.js';
import { contentDisposition } from '../../../ticketing/infrastructure/http/content-disposition.js';
import { AddCannedResponseAttachment, OpenCannedResponseAttachment, RemoveCannedResponseAttachment } from '../../application/canned-response-attachments.js';
import { ArchiveCannedResponse, CreateCannedResponse, DeleteCannedResponse, RestoreCannedResponse, UpdateCannedResponse } from '../../application/canned-response-administration.js';
import { GetCannedResponseHistory, ListCannedResponses, ListOfferedCannedResponses, RenderCannedResponse } from '../../application/canned-response-reading.js';
import type { CannedResponseTarget } from '../../application/ports/canned-response-target.directory.js';

/** The id of a quick reply in a path: any text up to a bound; what is not an id is a 404, the same as an id that does not exist. */
const replyPath = z.object({ id: z.string().min(1).max(100) });
type ReplyPath = z.infer<typeof replyPath>;
const filePath = z.object({ id: z.string().min(1).max(100), attachmentId: z.string().min(1).max(100) });
type FilePath = z.infer<typeof filePath>;
/** `inline` asks to show a raster image (the preview of the panel); anything else, and any other file, is a download. STRICT: nothing else rides along. */
const downloadQuery = z.strictObject({ disposition: z.enum(['attachment', 'inline']).optional() });
type DownloadQuery = z.infer<typeof downloadQuery>;

/** The part of the platform's response a download writes its headers to; the body is the stream. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/** The schemas guarantee exactly one of the two. */
/**
 * The actor of a history entry, in the kinds the contract names. An automation never changes a reply (ADR-0085 §3: a rule only reads a PRODUCT reply into a
 * note) and an integration never does either (ADR-0126 §2), so neither is ever in this history; were one there, it reads as the system rather than widening
 * the `/v1` contract for a value that does not occur.
 */
export const historyActorOf = (actor: ActorSummary): CannedResponseHistory['items'][number]['actor'] =>
  actor.type === 'AUTOMATION' || actor.type === 'INTEGRATION' ? { type: 'SYSTEM', id: actor.id } : { type: actor.type, id: actor.id };

const targetOf = (value: { readonly ticketId?: string | undefined; readonly escalationId?: string | undefined }): CannedResponseTarget =>
  value.escalationId === undefined ? { ticketId: value.ticketId as string } : { escalationId: value.escalationId };

/**
 * Quick replies over HTTP (ADR-0080 §9): an adapter that turns a request into a command with an identified actor (golden rule 3) and an `Err` into a problem. Agents
 * only (a Tasuke access token): never a customer token nor a product API key. Who may do what is the use cases' (golden rule 9); a reply the caller may not see is a
 * 404. A quick reply never sends anything: the picker and the render only hand text to the caller's composer.
 */
@Controller({ path: 'canned-responses', version: '1' })
@UseGuards(AgentAuthGuard)
export class CannedResponsesController {
  constructor(
    private readonly createCannedResponse: CreateCannedResponse,
    private readonly updateCannedResponse: UpdateCannedResponse,
    private readonly archiveCannedResponse: ArchiveCannedResponse,
    private readonly restoreCannedResponse: RestoreCannedResponse,
    private readonly deleteCannedResponse: DeleteCannedResponse,
    private readonly listOfferedCannedResponses: ListOfferedCannedResponses,
    private readonly renderCannedResponse: RenderCannedResponse,
    private readonly listCannedResponses: ListCannedResponses,
    private readonly getCannedResponseHistory: GetCannedResponseHistory,
    private readonly addCannedResponseAttachment: AddCannedResponseAttachment,
    private readonly removeCannedResponseAttachment: RemoveCannedResponseAttachment,
    private readonly openCannedResponseAttachment: OpenCannedResponseAttachment,
  ) {}

  /**
   * The picker of a composer (ADR-0080 §6): the replies the caller uses on that ticket or escalation, its topic (or an ancestor) first, then personal, team and
   * product. Never an INTERNAL_ONLY reply for `CUSTOMER_REPLY`. 404 `CANNED_RESPONSE_TARGET_NOT_FOUND` for a target the caller does not read; 422
   * `INVALID_CANNED_RESPONSE_QUERY` for a composer that does not fit it (`ESCALATION_NOTE` goes with `escalationId`, the others with `ticketId`).
   */
  @Get()
  @ApiOk(offeredCannedResponseListSchema)
  @ApiProblems(401, 404, 422, 500)
  async offered(@Query({ schema: listOfferedCannedResponsesQuerySchema }) query: ListOfferedCannedResponsesQuery, @CurrentActor() actor: AgentActorRef): Promise<OfferedCannedResponseList> {
    const items = orProblem(
      await this.listOfferedCannedResponses.execute({
        actor,
        target: targetOf(query),
        composer: query.composer,
        search: query.q,
        scope: query.scope,
        teamId: query.teamId,
        topicId: query.topicId,
        limit: query.limit,
      }),
    );
    return { items: items.map((item) => ({ ...item, topicIds: [...item.topicIds] })) };
  }

  /** The replies of one owner for its configuration page (ADR-0080 §9), archived ones on request. 403 to whoever does not see that scope. */
  @Get('managed')
  @ApiOk(cannedResponseListSchema)
  @ApiProblems(401, 403, 422, 500)
  async managed(@Query({ schema: listCannedResponsesQuerySchema }) query: ListCannedResponsesQuery, @CurrentActor() actor: AgentActorRef): Promise<CannedResponseList> {
    const items = orProblem(await this.listCannedResponses.execute({ actor, productId: query.productId, scope: query.scope, teamId: query.teamId, includeArchived: query.includeArchived }));
    return { items: items.map((item) => ({ ...item, topicIds: [...item.topicIds], attachments: item.attachments.map((file) => ({ ...file })), createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString() })) };
  }

  /**
   * A new quick reply (ADR-0080 §2-§6): the PRODUCT_ADMIN for the product scope, a member of the team (or the PRODUCT_ADMIN) for a team, anyone with a role in the
   * product for their own. 422 `INVALID_CANNED_RESPONSE` names the field; 409 `CANNED_RESPONSE_NAME_TAKEN` and `CANNED_RESPONSE_LIMIT_REACHED`.
   */
  @Post()
  @ApiOk(cannedResponseCreatedSchema, { status: 201, description: 'The quick reply was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createCannedResponseRequestSchema }) body: CreateCannedResponseRequest, @CurrentActor() actor: AgentActorRef): Promise<CannedResponseCreated> {
    const { cannedResponseId } = orProblem(
      await this.createCannedResponse.execute({ actor, productId: body.productId, scope: body.scope, teamId: body.teamId, usage: body.usage, title: body.title, shortcut: body.shortcut ?? null, topicIds: body.topicIds ?? [], text: body.text }),
    );
    return { id: cannedResponseId };
  }

  /** Changes the fields given (ADR-0080 §6); an archived reply is 409 `CANNED_RESPONSE_ARCHIVED`. Audited without the text, except for a personal reply. */
  @Patch(':id')
  @ApiNoContent({ description: 'The quick reply has that content' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async update(@Param({ schema: replyPath }) path: ReplyPath, @Body({ schema: updateCannedResponseRequestSchema }) body: UpdateCannedResponseRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(
      await this.updateCannedResponse.execute({
        actor,
        cannedResponseId: path.id,
        ...(body.usage === undefined ? {} : { usage: body.usage }),
        ...(body.title === undefined ? {} : { title: body.title }),
        ...(body.shortcut === undefined ? {} : { shortcut: body.shortcut }),
        ...(body.topicIds === undefined ? {} : { topicIds: body.topicIds }),
        ...(body.text === undefined ? {} : { text: body.text }),
      }),
    );
  }

  /** ADR-0080 §8: an archived reply is not offered and frees its title and shortcut. Idempotent. */
  @Post(':id/archive')
  @ApiNoContent({ description: 'The quick reply is archived' })
  @ApiProblems(401, 403, 404, 409, 500)
  async archive(@Param({ schema: replyPath }) path: ReplyPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.archiveCannedResponse.execute({ actor, cannedResponseId: path.id }));
  }

  /** ADR-0080 §8: offered again, unless another active reply of its owner took its title or shortcut (409 `CANNED_RESPONSE_NAME_TAKEN`). Idempotent. */
  @Post(':id/restore')
  @ApiNoContent({ description: 'The quick reply is active' })
  @ApiProblems(401, 403, 404, 409, 500)
  async restore(@Param({ schema: replyPath }) path: ReplyPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.restoreCannedResponse.execute({ actor, cannedResponseId: path.id }));
  }

  /** ADR-0080 §8: the definitive delete, of a personal reply or of an ARCHIVED product or team reply (409 `CANNED_RESPONSE_NOT_ARCHIVED` otherwise), with its own files. */
  @Delete(':id')
  @ApiNoContent({ description: 'The quick reply is deleted' })
  @ApiProblems(401, 403, 404, 409, 500)
  async delete(@Param({ schema: replyPath }) path: ReplyPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteCannedResponse.execute({ actor, cannedResponseId: path.id }));
  }

  /**
   * ADR-0080 §7: one more file of the reply (`multipart/form-data`, field `file`), by whoever manages it, with the rules of an attachment (ADR-0049): the per-file
   * limit (413 `ATTACHMENT_TOO_LARGE`), the type read from the content (415 `ATTACHMENT_TYPE_NOT_ALLOWED`), the scanner. At most 10 files and 18 MB together, those
   * of one reply that goes out (422 `TOO_MANY_ATTACHMENTS`, 413 `ATTACHMENT_TOO_LARGE`); an archived reply is 409 `CANNED_RESPONSE_ARCHIVED`.
   * 503 `ATTACHMENT_SCAN_UNAVAILABLE` when a configured antivirus cannot answer (retry).
   */
  @Post(':id/attachments')
  @UseInterceptors(AttachmentUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: { type: 'object', required: [UPLOAD_FIELD], properties: { [UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The file, with its name' } } },
  })
  @ApiOk(cannedResponseAttachmentSchema, { status: 201, description: 'The file belongs to the quick reply' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500, 503)
  async addAttachment(@Param({ schema: replyPath }) path: ReplyPath, @UploadedFile() file: UploadedFilePart | undefined, @CurrentActor() actor: AgentActorRef): Promise<CannedResponseAttachment> {
    const uploaded = orProblem(await this.addCannedResponseAttachment.execute({ actor, cannedResponseId: path.id, filename: file?.originalname ?? '', content: file?.buffer }));
    return { id: uploaded.attachmentId, fileName: uploaded.filename, size: uploaded.size, scanStatus: uploaded.scanStatus };
  }

  /**
   * ADR-0080 §7: the preview or the download of one of the reply's own files, for whoever reads the reply (uses or manages it; archived ones too). Served like a
   * ticket's file (ADR-0049 §4): streamed, `Content-Disposition: attachment` (`inline` only for a raster image asked for with `disposition=inline`), `nosniff`,
   * `CSP: sandbox` and `Cache-Control: private, no-store`. 409 `ATTACHMENT_NOT_AVAILABLE` while the scanner holds it back (`PENDING`, `INFECTED`, ADR-0049 §5).
   * 404 to whoever does not see the reply, and for a file that is not its own.
   */
  @Get(':id/attachments/:attachmentId')
  @ApiResponse({ status: 200, description: 'The bytes of the file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 404, 409, 422, 500)
  async downloadAttachment(@Param({ schema: filePath }) path: FilePath, @Query({ schema: downloadQuery }) query: DownloadQuery, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    const file = orProblem(await this.openCannedResponseAttachment.execute({ actor, cannedResponseId: path.id, attachmentId: path.attachmentId }));
    const inline = query.disposition === 'inline' && file.inlinable;
    response.setHeader('Content-Type', inline ? file.contentType : 'application/octet-stream');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', contentDisposition(inline ? 'inline' : 'attachment', file.filename));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', 'sandbox');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Readable.from(file.content));
  }

  /** ADR-0080 §7: removes one of the reply's files, by whoever manages it; its bytes leave the store. Copies already inserted in tickets stay. 404 `ATTACHMENT_NOT_FOUND`. */
  @Delete(':id/attachments/:attachmentId')
  @ApiNoContent({ description: 'The file is no longer the quick reply\'s' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async removeAttachment(@Param({ schema: filePath }) path: FilePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeCannedResponseAttachment.execute({ actor, cannedResponseId: path.id, attachmentId: path.attachmentId }));
  }

  /**
   * ADR-0080 §5, §7: the text with its fields resolved for that ticket (or the escalation's origin ticket) and the caller, for their composer only, and each clean
   * or unscanned file of the reply copied into a pending upload of the ticket for the caller (`attachments`, to send as `attachmentIds`); a pending or infected
   * file, and every file for the escalation's notes, comes back in `skipped` with its reason. 409
   * `CANNED_RESPONSE_INTERNAL_ONLY` for an INTERNAL_ONLY reply (or a specialist team's) into `CUSTOMER_REPLY`; 409 `CANNED_RESPONSE_ARCHIVED`; 403 to a caller who sees
   * it and does not use it (a PRODUCT_ADMIN outside its team).
   */
  @Post(':id/render')
  @HttpCode(200)
  @ApiOk(renderedCannedResponseSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async render(@Param({ schema: replyPath }) path: ReplyPath, @Body({ schema: renderCannedResponseRequestSchema }) body: RenderCannedResponseRequest, @CurrentActor() actor: AgentActorRef): Promise<RenderedCannedResponse> {
    const rendered = orProblem(await this.renderCannedResponse.execute({ actor, cannedResponseId: path.id, target: targetOf(body), composer: body.composer }));
    return { ...rendered, attachments: rendered.attachments.map((file) => ({ ...file })), skipped: rendered.skipped.map((file) => ({ ...file })) };
  }

  /** ADR-0080 §10: who changed a product or team reply and when, newest first, without the text; empty for a personal reply. Whoever manages it; 404 to whoever does not see it. */
  @Get(':id/history')
  @ApiOk(cannedResponseHistorySchema)
  @ApiProblems(401, 403, 404, 500)
  async history(@Param({ schema: replyPath }) path: ReplyPath, @CurrentActor() actor: AgentActorRef): Promise<CannedResponseHistory> {
    const entries = orProblem(await this.getCannedResponseHistory.execute({ actor, cannedResponseId: path.id }));
    return { items: entries.map((entry) => ({ change: entry.change, actor: historyActorOf(entry.actor), occurredAt: entry.occurredAt.toISOString() })) };
  }
}
