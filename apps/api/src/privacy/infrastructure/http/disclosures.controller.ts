import { Readable } from 'node:stream';
import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { askDataFileRequestSchema, disclosurePreviewSchema, internalTextsSchema, writeExtractRequestSchema } from '@tasuke/contracts';
import type { AskDataFileRequest, DisclosurePreview, InternalTexts, WriteExtractRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AskDataFile, DownloadDataFile, PreviewDisclosure, ReadInternalTexts, WriteExtract } from '../../application/disclosing.js';

const anId = z.string().min(1).max(100);
const requestPath = z.object({ id: anId });
type RequestPath = z.infer<typeof requestPath>;
const ticketPath = z.object({ id: anId, ticketId: anId });
type TicketPath = z.infer<typeof ticketPath>;

/** What the download needs of the platform's response. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/**
 * What a person who asks is told of their data, and the file with them (ADR-0191 §3). Only the «Responsable de privacidad» gets in; the use case decides (golden rule 9). Its
 * answers hold personal data, so none is cached and nothing in this file logs. Nothing here writes to the person: the officer gives them the file (golden rule 1).
 */
@Controller({ path: 'privacy/requests', version: '1' })
@UseGuards(AgentAuthGuard)
export class DisclosuresController {
  constructor(
    private readonly previewDisclosure: PreviewDisclosure,
    private readonly readInternalTexts: ReadInternalTexts,
    private readonly writeExtract: WriteExtract,
    private readonly askDataFile: AskDataFile,
    private readonly downloadDataFile: DownloadDataFile,
  ) {}

  /** What the file would tell, counted now. 409 `PERSONAL_DATA_REQUEST_NOT_DISCLOSURE` for a request that is not to see the data nor to take them away, as in every route of a file. */
  @Get(':id/disclosure')
  @Header('Cache-Control', 'no-store')
  @ApiOk(disclosurePreviewSchema)
  @ApiProblems(401, 403, 404, 409, 500)
  async preview(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef): Promise<DisclosurePreview> {
    const { contacts, copyAddresses, tickets, takenPart, mentions, moreMentions, withheld, extract } = orProblem(await this.previewDisclosure.execute({ actor, requestId: path.id }));
    return {
      contacts: [...contacts],
      copyAddresses: [...copyAddresses],
      tickets: tickets.map(({ id, number, subject, openedAt, internal }) => ({ id, number, subject, openedAt: openedAt.toISOString(), internal })),
      takenPart: [...takenPart],
      mentions: mentions.map((mention) => ({ ...mention, writtenAt: mention.writtenAt.toISOString() })),
      moreMentions,
      withheld,
      extract,
    };
  }

  /** What the team wrote among themselves about one ticket, which the file never carries by itself. 422 for a ticket that the person did not open. */
  @Get(':id/internal-texts/:ticketId')
  @Header('Cache-Control', 'no-store')
  @ApiOk(internalTextsSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async internalTexts(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<InternalTexts> {
    const texts = orProblem(await this.readInternalTexts.execute({ actor, requestId: path.id, ticketId: path.ticketId }));
    return { items: texts.map((text) => ({ ...text, writtenAt: text.writtenAt?.toISOString() ?? null })) };
  }

  /** What the file says of those texts. Changing it discards the file there was, which says something else. */
  @Put(':id/extract')
  @ApiNoContent({ description: 'The extract is as sent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async extract(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: writeExtractRequestSchema }) body: WriteExtractRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.writeExtract.execute({ actor, requestId: path.id, text: body.text }));
  }

  /**
   * Asks for the file, in place of the one there was. It is written in the background: `file` of the request says how it goes. 409 `PERSONAL_DATA_IDENTITY_NOT_CHECKED` and
   * `PERSONAL_DATA_PERSON_NOT_MARKED` before somebody checked who asks, and said which contacts they are.
   */
  @Post(':id/file')
  @HttpCode(204)
  @ApiNoContent({ description: 'The file is being prepared' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async askFile(@Param({ schema: requestPath }) path: RequestPath, @Body({ schema: askDataFileRequestSchema }) body: AskDataFileRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.askDataFile.execute({ actor, requestId: path.id, language: body.language }));
  }

  /** The ZIP. Each download is written down. 409 `PERSONAL_DATA_FILE_NOT_READY` before it is ready and after its seven days. */
  @Get(':id/file')
  @ApiResponse({ status: 200, description: 'The bytes of the file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 409, 500)
  async download(@Param({ schema: requestPath }) path: RequestPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    const file = orProblem(await this.downloadDataFile.execute({ actor, requestId: path.id }));
    response.setHeader('Content-Type', 'application/octet-stream');
    response.setHeader('Content-Length', String(file.size));
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Readable.from(file.content));
  }
}
