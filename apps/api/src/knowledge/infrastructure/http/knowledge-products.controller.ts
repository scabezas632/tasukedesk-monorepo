import { Controller, Get, UseGuards } from '@nestjs/common';
import { knowledgeProductListSchema } from '@tasuke/contracts';
import type { KnowledgeProductList } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ListKnowledgeProducts } from '../../application/list-knowledge-products.js';

/** The products of Dojo over HTTP (ADR-0170 §9). Agents only: never a customer token nor a product API key. */
@Controller({ path: 'knowledge/products', version: '1' })
export class KnowledgeProductsController {
  constructor(private readonly listProducts: ListKnowledgeProducts) {}

  /** The products the caller opens in Dojo, by name, and what they may do in each: `READER`, `AUTHOR`, `EDITOR` or `ADMIN`. Empty without a role in any product. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(knowledgeProductListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<KnowledgeProductList> {
    return { items: (await this.listProducts.execute({ actor })).map((product) => ({ ...product })) };
  }
}
