import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { knowledgeAuthorListSchema, knowledgeProductListSchema, knowledgeTopicListSchema } from '@tasuke/contracts';
import type { KnowledgeAuthorList, KnowledgeProductList, KnowledgeTopicList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListKnowledgeTopics } from '../../application/article-reading.js';
import { ListKnowledgeAuthors } from '../../application/article-review.js';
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
}
