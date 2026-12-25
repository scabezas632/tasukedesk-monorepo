import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { articleSuggestionListSchema, customerArticleQuerySchema, customerArticleSchema, recordArticleReadingRequestSchema, shownArticlesRequestSchema, suggestArticlesRequestSchema } from '@tasuke/contracts';
import type { ArticleSuggestionList, CustomerArticle, CustomerArticleQuery, RecordArticleReadingRequest, ShownArticlesRequest, SuggestArticlesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CountShownArticles } from '../../application/article-indicators.js';
import { RecordArticleReading } from '../../application/article-readings.js';
import { GetCustomerArticle, ReadCustomerArticleImage, SuggestArticles } from '../../application/customer-articles.js';
import { ARTICLE_IMAGE_CONTENT_TYPE } from '../../application/ports/article-images.js';
import { articleImageResponse } from './article-image.response.js';
import type { HeaderSink } from './article-image.response.js';

const articlePath = z.object({ id: z.string().min(1).max(100) });
type ArticlePath = z.infer<typeof articlePath>;

/** The academy as the widget of a customer reads it (ADR-0170 §2, §4), under `/v1/me`. Only a customer gets in; the use cases decide of which product (golden rule 9). */
@Controller({ path: 'me', version: '1' })
@UseGuards(ContactAuthGuard)
export class CustomerArticlesController {
  constructor(
    private readonly suggestArticles: SuggestArticles,
    private readonly getArticle: GetCustomerArticle,
    private readonly readImage: ReadCustomerArticleImage,
    private readonly recordReadingOf: RecordArticleReading,
    private readonly countShown: CountShownArticles,
  ) {}

  /**
   * At most three published articles for the request the customer is writing: those of the topic they chose and of the ones that contain it first, ordered by what they have written so far. It
   * changes nothing. What they write travels in the body because they have not sent it: it is neither kept, nor logged, nor searched for in the database. Empty while the product has the
   * suggestions off, and for a group's customer without an alias the group offers now.
   */
  @Post('article-suggestions')
  @HttpCode(200)
  @ApiOk(articleSuggestionListSchema)
  @ApiProblems(400, 401, 403, 422, 500, 503)
  async suggest(@Body({ schema: suggestArticlesRequestSchema }) body: SuggestArticlesRequest, @CurrentContact() actor: ContactActor): Promise<ArticleSuggestionList> {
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

  /** What is published of an article of the customer's product, also after its review passed. Anything else is the same 404 `ARTICLE_NOT_FOUND`, a draft and a product with the suggestions off included. */
  @Get('articles/:id')
  @ApiOk(customerArticleSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async read(@Param({ schema: articlePath }) path: ArticlePath, @Query({ schema: customerArticleQuerySchema }) query: CustomerArticleQuery, @CurrentContact() actor: ContactActor): Promise<CustomerArticle> {
    return { ...orProblem(await this.getArticle.execute({ actor, articleId: path.id, aliasId: query.aliasId })) };
  }

  /**
   * The customer opened the article, or said whether it solved their request. The agents who read the ticket they open in the next day see it next to it; it is forgotten after twelve
   * months. Said again it is the same reading, and without `resolved` it keeps the answer it had. 404 `ARTICLE_NOT_FOUND` as for reading it.
   */
  @Put('articles/:id/reading')
  @HttpCode(204)
  @ApiNoContent({ description: 'The reading is kept' })
  @ApiProblems(400, 401, 403, 404, 422, 500, 503)
  async recordReading(@Param({ schema: articlePath }) path: ArticlePath, @Body({ schema: recordArticleReadingRequestSchema }) body: RecordArticleReadingRequest, @CurrentContact() actor: ContactActor): Promise<void> {
    orProblem(await this.recordReadingOf.execute({ actor, articleId: path.id, ...body }));
  }

  /** An image that a published article of the customer's product shows now, as WebP. Anything else is the same 404 `ARTICLE_IMAGE_NOT_FOUND`. */
  @Get('article-images/:id')
  @ApiResponse({ status: 200, description: 'The image, as WebP', content: { [ARTICLE_IMAGE_CONTENT_TYPE]: { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async image(@Param({ schema: articlePath }) path: ArticlePath, @Query({ schema: customerArticleQuerySchema }) query: CustomerArticleQuery, @CurrentContact() actor: ContactActor, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    return articleImageResponse(orProblem(await this.readImage.execute({ actor, imageId: path.id, aliasId: query.aliasId })), response);
  }
}
