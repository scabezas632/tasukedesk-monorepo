import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { captionGenerationSchema, generateArticleCaptionsRequestSchema, videoCaptionGenerationSchema } from '@tasuke/contracts';
import type { CaptionGeneration, GenerateArticleCaptionsRequest, VideoCaptionGeneration } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DiscardCaptionGeneration, GenerateArticleCaptions, ReadCaptionGeneration } from '../../application/caption-generation.js';

const videoPath = z.object({ productId: z.string().min(1).max(100), videoId: z.string().min(1).max(100) });
type VideoPath = z.infer<typeof videoPath>;

/** The subtitles that a service writes for a video (ADR-0179 §7), over HTTP. Agents only, whoever writes in the product: the use cases decide (golden rule 9). */
@Controller({ path: 'knowledge/products/:productId/videos/:videoId/caption-generation', version: '1' })
@UseGuards(AgentAuthGuard)
export class CaptionGenerationController {
  constructor(
    private readonly generate: GenerateArticleCaptions,
    private readonly read: ReadCaptionGeneration,
    private readonly discard: DiscardCaptionGeneration,
  ) {}

  /**
   * Has the subtitles of a video written, in the language that is spoken in it: a video that is ready, or one with the sound of another language for it. It takes minutes, with nobody waiting:
   * `GET` says how it goes. Asked again meanwhile it is the same work, and in another language the last one counts. What comes out is a draft for a person to review, and changes no article. 409
   * `CAPTION_GENERATOR_NOT_CONFIGURED` in an installation without a service, which `GET /v1/knowledge/products` says.
   */
  @Post()
  @HttpCode(202)
  @ApiOk(captionGenerationSchema, { status: 202, description: 'They are being written' })
  @ApiProblems(400, 401, 403, 404, 409, 422, 500)
  async start(@Param({ schema: videoPath }) path: VideoPath, @Body({ schema: generateArticleCaptionsRequestSchema }) body: GenerateArticleCaptionsRequest, @CurrentActor() actor: AgentActorRef): Promise<CaptionGeneration> {
    return orProblem(await this.generate.execute({ actor, ...path, language: body.language }));
  }

  /**
   * How the subtitles of a video are going: being written, ready to review or failed. Those that are ready are read as any others, and an article names them once somebody reviewed them. `null`
   * when nobody asked for any, they were discarded, or nobody reviewed them for a week.
   */
  @Get()
  @ApiOk(videoCaptionGenerationSchema)
  @ApiProblems(401, 403, 422, 500)
  async state(@Param({ schema: videoPath }) path: VideoPath, @CurrentActor() actor: AgentActorRef): Promise<VideoCaptionGeneration> {
    return { generation: orProblem(await this.read.execute({ actor, ...path })) };
  }

  /** Cancels the subtitles that are being written, or discards those that wait for somebody. The ones an article names already stay. Said again it is the same. */
  @Delete()
  @HttpCode(204)
  @ApiNoContent({ description: 'There are none on their way nor waiting' })
  @ApiProblems(401, 403, 422, 500)
  async remove(@Param({ schema: videoPath }) path: VideoPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.discard.execute({ actor, ...path }));
  }
}
