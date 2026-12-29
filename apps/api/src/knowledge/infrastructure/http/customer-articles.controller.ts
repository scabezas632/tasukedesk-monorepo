import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { articleCaptionsSchema, articleCompletionSchema, articleLanguageQuerySchema, articleVideoSchema, completeArticleRequestSchema, customerArticleSchema, offeredArticleListSchema, recordArticleReadingRequestSchema, shownArticlesRequestSchema, suggestArticlesRequestSchema } from '@tasuke/contracts';
import type { ArticleCaptions, ArticleCompletion, ArticleLanguageQuery, ArticleVideo, CompleteArticleRequest, CustomerArticle, OfferedArticleList, RecordArticleReadingRequest, ShownArticlesRequest, SuggestArticlesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { AllowsPortalSession, ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CountShownArticles } from '../../application/article-indicators.js';
import { RecordArticleReading } from '../../application/article-readings.js';
import { GetCustomerArticle, ReadCustomerArticleCaptions, ReadCustomerArticleImage, SuggestArticles, WatchCustomerArticleVideo } from '../../application/customer-articles.js';
import { CompleteArticle } from '../../application/customer-courses.js';
import { ARTICLE_IMAGE_CONTENT_TYPE } from '../../application/ports/article-images.js';
import { articleImageResponse } from './article-image.response.js';
import type { HeaderSink } from './article-image.response.js';
import { captionsView, videoView } from './article-video.views.js';
import { completionOrNull, completionView, offeredExamOrNull } from './completion.views.js';

const articlePath = z.object({ id: z.string().min(1).max(100) });
type ArticlePath = z.infer<typeof articlePath>;
const articleImagePath = articlePath.extend({ imageId: z.string().min(1).max(100) });
type ArticleImagePath = z.infer<typeof articleImagePath>;
const articleVideoPath = articlePath.extend({ videoId: z.string().min(1).max(100) });
type ArticleVideoPath = z.infer<typeof articleVideoPath>;
const articleCaptionsPath = articlePath.extend({ captionsId: z.string().min(1).max(100) });
type ArticleCaptionsPath = z.infer<typeof articleCaptionsPath>;

/**
 * What a customer reads of the academy (ADR-0170 §2, §4), under `/v1/me`: the articles offered in the form of a request, and one of them, wherever they found it. Only a customer gets in; the
 * use cases decide of which product (golden rule 9).
 */
@Controller({ path: 'me', version: '1' })
@UseGuards(ContactAuthGuard)
export class CustomerArticlesController {
  constructor(
    private readonly suggestArticles: SuggestArticles,
    private readonly getArticle: GetCustomerArticle,
    private readonly readImage: ReadCustomerArticleImage,
    private readonly watchVideo: WatchCustomerArticleVideo,
    private readonly readCaptions: ReadCustomerArticleCaptions,
    private readonly recordReadingOf: RecordArticleReading,
    private readonly countShown: CountShownArticles,
    private readonly completeArticle: CompleteArticle,
  ) {}

  /**
   * At most three published articles for the request the customer is writing: those of the topic they chose and of the ones that contain it first, ordered by what they have written so far. It
   * changes nothing. What they write travels in the body because they have not sent it: it is neither kept, nor logged, nor searched for in the database. Empty while the product has the
   * suggestions off, and for a group's customer without an alias the group offers now.
   */
  @Post('article-suggestions')
  @HttpCode(200)
  @ApiOk(offeredArticleListSchema)
  @ApiProblems(400, 401, 403, 422, 500, 503)
  async suggest(@Body({ schema: suggestArticlesRequestSchema }) body: SuggestArticlesRequest, @CurrentContact() actor: ContactActor): Promise<OfferedArticleList> {
    return { items: (await this.suggestArticles.execute({ actor, ...body })).map((article) => ({ ...article })) };
  }

  /**
   * The widget showed these articles for a request being written: each one adds one to its count of the hour, and nothing says to whom. What the customer could not be shown is not counted,
   * and the answer is the same.
   */
  @Post('article-suggestions/shown')
  @HttpCode(204)
  @ApiNoContent({ description: 'Counted' })
  @ApiProblems(400, 401, 403, 422, 500, 503)
  async shown(@Body({ schema: shownArticlesRequestSchema }) body: ShownArticlesRequest, @CurrentContact() actor: ContactActor): Promise<void> {
    await this.countShown.execute({ actor, ...body });
  }

  /** What is published of an article of the customer's product, or of a product of their group, also after its review passed. It comes in `language`, or in the original one while it is not published in it (ADR-0172 §2). Anything else is the same 404 `ARTICLE_NOT_FOUND`, a draft included. */
  @AllowsPortalSession()
  @Get('articles/:id')
  @ApiOk(customerArticleSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async read(@Param({ schema: articlePath }) path: ArticlePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor): Promise<CustomerArticle> {
    const { completion, exam, languages, video, ...article } = orProblem(await this.getArticle.execute({ actor, articleId: path.id, language }));
    const shown = video === null ? { video, videos: [] } : { video: { ...video, captions: [...video.captions], audios: [...video.audios] }, videos: [{ id: video.id, duration: video.duration }] };
    return { ...article, ...shown, languages: [...languages], completion: completionOrNull(completion), exam: offeredExamOrNull(exam) };
  }

  /**
   * The customer opened the article, in the request they were writing or in the academy (`place`), or said whether it helped them. The agents who read the ticket they open in the next day see
   * it next to it; it is forgotten after twelve months. Said again of the same place it is the same reading, and without `resolved` it keeps the answer it had. 404 `ARTICLE_NOT_FOUND` as for
   * reading it.
   */
  @AllowsPortalSession()
  @Put('articles/:id/reading')
  @HttpCode(204)
  @ApiNoContent({ description: 'The reading is kept' })
  @ApiProblems(400, 401, 403, 404, 422, 500, 503)
  async recordReading(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: recordArticleReadingRequestSchema }) body: RecordArticleReadingRequest, @CurrentContact() actor: ContactActor): Promise<void> {
    orProblem(await this.recordReadingOf.execute({ actor, articleId: path.id, ...body }));
  }

  /**
   * «Marcar como leído» (ADR-0170 §5): the customer completed the article, `number` being the publication they had open. It counts in every path that has it, and finishes those where nothing
   * is left. Said again it is the same, with the day it was; of a later publication it is completed again. It stays until who administers the product erases it, whose editors see who did
   * (§9, §10). 404 `ARTICLE_NOT_FOUND` as for reading it; 409 `EXAM_REQUIRED` when passing its exam is what completes it (§6).
   */
  @AllowsPortalSession()
  @Put('articles/:id/completion')
  @ApiOk(articleCompletionSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422, 500, 503)
  async complete(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: completeArticleRequestSchema }) body: CompleteArticleRequest, @CurrentContact() actor: ContactActor): Promise<ArticleCompletion> {
    return completionView(orProblem(await this.completeArticle.execute({ actor, articleId: path.id, ...body })));
  }

  /** An image that the articles of the same product show now, as WebP. Anything else is the same 404 `ARTICLE_IMAGE_NOT_FOUND`, one of an article the customer does not read included. */
  @AllowsPortalSession()
  @Get('articles/:id/images/:imageId')
  @ApiResponse({ status: 200, description: 'The image, as WebP', content: { [ARTICLE_IMAGE_CONTENT_TYPE]: { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async image(@Param({ schema: articleImagePath }) path: ArticleImagePath, @CurrentContact() actor: ContactActor, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    return articleImageResponse(orProblem(await this.readImage.execute({ actor, articleId: path.id, imageId: path.imageId })), response);
  }

  /**
   * Where to watch a video that the articles of the same product show now: each version with its address, for an hour at most, which a player opens as it is and by parts; once it expires, ask
   * again. Asked only when the customer wants to watch it. Anything else is the same 404 `ARTICLE_VIDEO_NOT_FOUND`, as for an image.
   */
  @AllowsPortalSession()
  @Get('articles/:id/videos/:videoId')
  @Header('Cache-Control', 'no-store')
  @ApiOk(articleVideoSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async video(@Param({ schema: articleVideoPath }) path: ArticleVideoPath, @CurrentContact() actor: ContactActor): Promise<ArticleVideo> {
    return videoView(orProblem(await this.watchVideo.execute({ actor, articleId: path.id, videoId: path.videoId })));
  }

  /** ADR-0179 §5: what the subtitles of the video of an article say, in one of the languages it offers them in, asked for once the customer turns them on. Anything else is a 404 `ARTICLE_CAPTIONS_NOT_FOUND`. */
  @AllowsPortalSession()
  @Get('articles/:id/captions/:captionsId')
  @ApiOk(articleCaptionsSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async captions(@Param({ schema: articleCaptionsPath }) path: ArticleCaptionsPath, @CurrentContact() actor: ContactActor): Promise<ArticleCaptions> {
    return captionsView(orProblem(await this.readCaptions.execute({ actor, articleId: path.id, captionsId: path.captionsId })));
  }
}
