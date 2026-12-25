import { Body, Controller, Get, HttpCode, Param, Put, Query, UseGuards } from '@nestjs/common';
import { articleIndicatorsQuerySchema, articleIndicatorsSchema, knowledgeAuthorListSchema, knowledgeProductListSchema, knowledgeSettingsSchema, knowledgeTopicListSchema } from '@tasuke/contracts';
import type { ArticleIndicators, ArticleIndicatorsQuery, KnowledgeAuthorList, KnowledgeProductList, KnowledgeSettings, KnowledgeTopicList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetArticleIndicators } from '../../application/article-indicators.js';
import { ListKnowledgeTopics } from '../../application/article-reading.js';
import { ListKnowledgeAuthors } from '../../application/article-review.js';
import { ChangeKnowledgeSettings, GetKnowledgeSettings } from '../../application/knowledge-settings.js';
import { ListKnowledgeProducts } from '../../application/list-knowledge-products.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;

/** The products of Dojo over HTTP (ADR-0170 §9). Agents only: never a customer token nor a product API key. */
@Controller({ path: 'knowledge/products', version: '1' })
export class KnowledgeProductsController {
  constructor(
    private readonly listProducts: ListKnowledgeProducts,
    private readonly listTopics: ListKnowledgeTopics,
    private readonly listAuthors: ListKnowledgeAuthors,
    private readonly getSettings: GetKnowledgeSettings,
    private readonly configure: ChangeKnowledgeSettings,
    private readonly getIndicators: GetArticleIndicators,
  ) {}

  /** The products the caller opens in Dojo, by name, and what they may do in each: `READER`, `AUTHOR`, `EDITOR` or `ADMIN`. Empty without a role in any product. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(knowledgeProductListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<KnowledgeProductList> {
    return { items: (await this.listProducts.execute({ actor })).map((product) => ({ ...product })) };
  }

  /** The topics an article of the product may have, archived ones flagged, for anybody who opens the product in Dojo: whoever has no role in Desk reads them nowhere else. */
  @Get(':productId/topics')
  @UseGuards(AgentAuthGuard)
  @ApiOk(knowledgeTopicListSchema)
  @ApiProblems(401, 403, 500)
  async topics(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<KnowledgeTopicList> {
    return { items: orProblem(await this.listTopics.execute({ actor, productId: path.productId })).map((topic) => ({ ...topic })) };
  }

  /** Who may be in charge of an article of the product (ADR-0170 §3), by name: the active people who write in it. For an editor or above, who names them. */
  @Get(':productId/authors')
  @UseGuards(AgentAuthGuard)
  @ApiOk(knowledgeAuthorListSchema)
  @ApiProblems(401, 403, 500)
  async authors(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<KnowledgeAuthorList> {
    return { items: orProblem(await this.listAuthors.execute({ actor, productId: path.productId })).map((author) => ({ ...author })) };
  }

  /**
   * How the articles did in a period, those offered before a ticket and, apart, those read in the academy (ADR-0170 §3, §4), for an editor or above: `to` is not in it, and it has 366 days at
   * most. What was shown is counted by the hour. All of it is forgotten after twelve months, so an older period counts nothing.
   */
  @Get(':productId/indicators')
  @UseGuards(AgentAuthGuard)
  @ApiOk(articleIndicatorsSchema)
  @ApiProblems(401, 403, 422, 500)
  async indicators(@Param({ schema: productPath }) path: ProductPath, @Query({ schema: articleIndicatorsQuerySchema }) query: ArticleIndicatorsQuery, @CurrentActor() actor: AgentActorRef): Promise<ArticleIndicators> {
    const { items, ...rest } = orProblem(await this.getIndicators.execute({ actor, productId: path.productId, from: new Date(query.from), to: new Date(query.to) }));
    return { ...rest, items: items.map((item) => ({ ...item, topicIds: [...item.topicIds] })) };
  }

  /** What the product decided of its academy (ADR-0170 §4, §8), for who administers it. The suggestions are off, and the academy has no name, until they say otherwise. */
  @Get(':productId/settings')
  @UseGuards(AgentAuthGuard)
  @ApiOk(knowledgeSettingsSchema)
  @ApiProblems(401, 403, 500)
  async settings(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<KnowledgeSettings> {
    return { ...orProblem(await this.getSettings.execute({ actor, productId: path.productId })) };
  }

  /**
   * Whoever administers the product turns «Sugerir artículos en el widget» on and off, which the open widgets take with the next form they read, and names its academy. A name that is too long,
   * or of several lines, is a 422 `INVALID_KNOWLEDGE_SETTINGS`.
   */
  @Put(':productId/settings')
  @HttpCode(204)
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The settings are the ones sent' })
  @ApiProblems(400, 401, 403, 409, 422, 500)
  async changeSettings(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: knowledgeSettingsSchema }) body: KnowledgeSettings, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.configure.execute({ actor, productId: path.productId, values: body }));
  }
}
