import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { productAliasListSchema } from '@tasuke/contracts';
import type { ProductAliasList } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListProductAliases } from '../../application/list-product-aliases.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/**
 * ADR-0116 §14, §15: the aliases of the product groups that point at a product, for its agents (the rule editor's `ALIAS` condition and the report filters). The guard
 * only authenticates (golden rule 9); the use case decides: everybody with a role in the product, as for its topics. Aliases are no personal data (golden rule 7).
 */
@Controller({ version: '1' })
export class ProductAliasesController {
  constructor(private readonly listProductAliases: ListProductAliases) {}

  /** Group by group (oldest first), each group's aliases in its administrator's order, unavailable ones flagged. Not paged. 403 to anybody without a role in it. */
  @Get('products/:productId/aliases')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productAliasListSchema)
  @ApiProblems(401, 403, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @CurrentActor() actor: AgentActorRef): Promise<ProductAliasList> {
    const { items } = orProblem(await this.listProductAliases.execute({ actor, productId: path.productId }));
    return { items: items.map((alias) => ({ id: alias.id, label: alias.label, groupId: alias.groupId, groupName: alias.groupName, available: alias.available })) };
  }
}
