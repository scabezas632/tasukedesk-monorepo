import { Body, Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { articleVideoSchema, articleVideoStartedSchema, startArticleVideoRequestSchema, temporaryAddressSchema, uploadArticleVideoRequestSchema } from '@tasuke/contracts';
import type { ArticleVideo, ArticleVideoStarted, StartArticleVideoRequest, TemporaryAddress, UploadArticleVideoRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddressArticleVideoUpload, CompleteArticleVideo, StartArticleVideo, WatchArticleVideo } from '../../application/article-videos.js';
import { addressView, videoView } from './article-video.views.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;
const videoPath = productPath.extend({ videoId: z.string().min(1).max(100) });
type VideoPath = z.infer<typeof videoPath>;

/**
 * The videos of the articles over HTTP (ADR-0170 §1): what the API says of them, never their bytes, which go between the browser and the store with the temporary addresses answered here.
 * Agents only; the use cases decide (golden rule 9). No answer with an address is kept by anybody on the way.
 */
@Controller({ path: 'knowledge/products', version: '1' })
@UseGuards(AgentAuthGuard)
export class ArticleVideosController {
  constructor(
    private readonly startVideo: StartArticleVideo,
    private readonly addressUpload: AddressArticleVideoUpload,
    private readonly completeVideo: CompleteArticleVideo,
    private readonly watchVideo: WatchArticleVideo,
  ) {}

  /**
   * Announces a video of a product, for whoever writes in it, once their browser has its versions: MP4, each quality once at most, in the box of its quality either way up (1920 × 1080, 1280 ×
   * 720, 854 × 480) and of 2 GB at most, for thirty minutes at most. 422 `INVALID_ARTICLE_VIDEO` names what breaks a rule. Then each version is sent with an address of `uploads`, and
   * `completion` says that they all were. 409 `ARTICLE_VIDEOS_NOT_CONFIGURED` in an installation that keeps no videos, which `GET /v1/knowledge/products` says. A video no article names for a
   * week is deleted, half sent or not.
   */
  @Post(':productId/videos')
  @ApiOk(articleVideoStartedSchema, { status: 201, description: 'The versions may be sent' })
  @ApiProblems(400, 401, 403, 409, 422, 500)
  async start(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: startArticleVideoRequestSchema }) body: StartArticleVideoRequest, @CurrentActor() actor: AgentActorRef): Promise<ArticleVideoStarted> {
    return { ...orProblem(await this.startVideo.execute({ actor, productId: path.productId, ...body })) };
  }

  /**
   * Where to send one of the versions that were announced: a request with that method, those headers and the file as its body. It takes only a file of the size and the type announced, once, and
   * it starts before `expiresAt`, an hour at most: ask for it right before sending. 404 `ARTICLE_VIDEO_NOT_FOUND` for a version that was not announced, and once the video is ready.
   */
  @Post(':productId/videos/:videoId/uploads')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(temporaryAddressSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422, 500)
  async upload(@Param({ schema: videoPath }) path: VideoPath, @Body({ schema: uploadArticleVideoRequestSchema }) body: UploadArticleVideoRequest, @CurrentActor() actor: AgentActorRef): Promise<TemporaryAddress> {
    return addressView(orProblem(await this.addressUpload.execute({ actor, ...path, quality: body.quality })));
  }

  /**
   * Every version was sent: the video is ready to be named by an article of the product, `![title](video:<id>)`, once each of them is where it was sent, an MP4 of the size announced. 409
   * `ARTICLE_VIDEO_INCOMPLETE` otherwise. Said again it is the same.
   */
  @Post(':productId/videos/:videoId/completion')
  @HttpCode(204)
  @ApiNoContent({ description: 'The video is ready' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async complete(@Param({ schema: videoPath }) path: VideoPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.completeVideo.execute({ actor, ...path }));
  }

  /**
   * Where to watch a video of a product: any that is ready for whoever writes in it and, for whoever only reads, one that an article published now shows. Anything else is the same 404
   * `ARTICLE_VIDEO_NOT_FOUND`. Each version has an address of its own, for an hour at most, which a player opens as it is and by parts; once it expires, ask again.
   */
  @Get(':productId/videos/:videoId')
  @Header('Cache-Control', 'no-store')
  @ApiOk(articleVideoSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async watch(@Param({ schema: videoPath }) path: VideoPath, @CurrentActor() actor: AgentActorRef): Promise<ArticleVideo> {
    return videoView(orProblem(await this.watchVideo.execute({ actor, ...path })));
  }
}
