import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { academySchema, academySectionSchema, offeredArticleListSchema, searchArticlesRequestSchema } from '@tasuke/contracts';
import type { Academy, AcademySection, OfferedArticleList, SearchArticlesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetAcademy, GetAcademySection, SearchArticles } from '../../application/customer-academy.js';
import type { OfferedArticle } from '../../application/customer-articles.js';

const sectionPath = z.object({ id: z.string().min(1).max(100) });
type SectionPath = z.infer<typeof sectionPath>;

const listed = (articles: readonly OfferedArticle[]): OfferedArticleList['items'] => articles.map((article) => ({ ...article }));

/** The academy as a customer goes through it (ADR-0170 §2, §8), under `/v1/me`: what is published in their product, or in any product of their group. It asks nothing of the suggestions. */
@Controller({ path: 'me', version: '1' })
@UseGuards(ContactAuthGuard)
export class CustomerAcademyController {
  constructor(
    private readonly getAcademy: GetAcademy,
    private readonly getSection: GetAcademySection,
    private readonly searchArticles: SearchArticles,
  ) {}

  /** What the customer finds when they open the academy: its name, if the product gave it one, and its sections with something to read, each with its first articles. */
  @Get('academy')
  @ApiOk(academySchema)
  @ApiProblems(401, 403, 500, 503)
  async home(@CurrentContact() actor: ContactActor): Promise<Academy> {
    const { name, sections } = await this.getAcademy.execute({ actor });
    return { name, sections: sections.map(({ articles, ...section }) => ({ ...section, articles: listed(articles) })) };
  }

  /** One of those sections whole, with the topics inside it. 404 `ACADEMY_SECTION_NOT_FOUND` for any other, one that has nothing to read now included. */
  @Get('academy/sections/:id')
  @ApiOk(academySectionSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async section(@Param({ schema: sectionPath }) path: SectionPath, @CurrentContact() actor: ContactActor): Promise<AcademySection> {
    const { articles, topics, ...section } = orProblem(await this.getSection.execute({ actor, sectionId: path.id }));
    return { ...section, articles: listed(articles), topics: topics.map(({ articles: inside, ...topic }) => ({ ...topic, articles: listed(inside) })) };
  }

  /**
   * At most twenty published articles that say what the customer looks for, the ones that say the most of it first. The last word may be half written. It changes nothing. What they write
   * travels in the body: it is neither kept, nor logged, nor searched for in the database.
   */
  @Post('article-search')
  @HttpCode(200)
  @ApiOk(offeredArticleListSchema)
  @ApiProblems(400, 401, 403, 422, 500, 503)
  async search(@Body({ schema: searchArticlesRequestSchema }) { q, language }: SearchArticlesRequest, @CurrentContact() actor: ContactActor): Promise<OfferedArticleList> {
    return { items: listed(await this.searchArticles.execute({ actor, text: q, language })) };
  }
}
