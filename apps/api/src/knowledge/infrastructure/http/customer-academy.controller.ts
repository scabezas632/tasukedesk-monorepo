import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { academyPathSchema, academySchema, academySectionSchema, articleLanguageQuerySchema, foundArticleListSchema, searchArticlesRequestSchema } from '@tasuke/contracts';
import type { Academy, AcademyPath, AcademySection, ArticleLanguageQuery, FoundArticleList, SearchArticlesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { AllowsPortalSession, ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { PortalAddress } from '../../../shared/infrastructure/http/portal-address.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetAcademy, GetAcademySection, SearchArticles } from '../../application/customer-academy.js';
import { GetCustomerPath } from '../../application/customer-paths.js';
import { academyArticle, academyArticles, academyPath, offeredExamOrNull } from './completion.views.js';

const placePath = z.object({ id: z.string().min(1).max(100) });
type PlacePath = z.infer<typeof placePath>;

/** The academy as a customer goes through it (ADR-0170 §2, §8), under `/v1/me`: what is published in their product, or in any product of their group, in the `language` they read or else in the original one (ADR-0172 §2). It asks nothing of the suggestions. */
@Controller({ path: 'me', version: '1' })
@UseGuards(ContactAuthGuard)
@AllowsPortalSession()
export class CustomerAcademyController {
  constructor(
    private readonly getAcademy: GetAcademy,
    private readonly getSection: GetAcademySection,
    private readonly searchArticles: SearchArticles,
    private readonly getPath: GetCustomerPath,
  ) {}

  /**
   * What the customer finds when they open the academy: its name, if the product gave it one, its paths, with how far they are in each, the one they go on with, whole, its sections with
   * something to read, how many certificates they have, and whether they see the progress of their company.
   */
  @Get('academy')
  @ApiOk(academySchema)
  @ApiProblems(401, 403, 422, 500, 503)
  async home(@Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<Academy> {
    const { paths, current, sections, ...rest } = await this.getAcademy.execute({ actor, language });
    return {
      ...rest,
      paths: paths.map(({ finishedAt, exam, ...path }) => ({ ...path, finishedAt: finishedAt?.toISOString() ?? null, exam: offeredExamOrNull(exam) })),
      current: current === null ? null : academyPath(current, portal),
      sections: [...sections],
    };
  }

  /** One of those sections whole, with the topics inside it. 404 `ACADEMY_SECTION_NOT_FOUND` for any other, one that has nothing to read now included. */
  @Get('academy/sections/:id')
  @ApiOk(academySectionSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async section(@Param({ schema: placePath }) path: PlacePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor): Promise<AcademySection> {
    const { articles, topics, ...section } = orProblem(await this.getSection.execute({ actor, sectionId: path.id, language }));
    return { ...section, articles: academyArticles(articles), topics: topics.map(({ articles: inside, ...topic }) => ({ ...topic, articles: academyArticles(inside) })) };
  }

  /** A path the customer goes through (ADR-0170 §5): the articles they read now of it, in its order, with the ones they completed, and the exam it ends with. 404 `LEARNING_PATH_NOT_FOUND` for any other, one that has nothing to read now included. */
  @Get('learning-paths/:id')
  @ApiOk(academyPathSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async path(@Param({ schema: placePath }) path: PlacePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<AcademyPath> {
    return academyPath(orProblem(await this.getPath.execute({ actor, pathId: path.id, language })), portal);
  }

  /**
   * At most twenty published articles that say what the customer looks for, the ones that say the most of it first, each with a piece of it that says so. The last word may be half written. It
   * changes nothing. What they write travels in the body: it is neither kept, nor logged, nor searched for in the database.
   */
  @Post('article-search')
  @HttpCode(200)
  @ApiOk(foundArticleListSchema)
  @ApiProblems(400, 401, 403, 422, 500, 503)
  async search(@Body({ schema: searchArticlesRequestSchema }) { q, language }: SearchArticlesRequest, @CurrentContact() actor: ContactActor): Promise<FoundArticleList> {
    const found = await this.searchArticles.execute({ actor, text: q, language });
    return { items: found.map(({ excerpt, ...article }) => ({ ...academyArticle(article), excerpt: [...excerpt] })) };
  }
}
