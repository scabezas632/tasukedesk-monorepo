import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { listProductAgentsQuerySchema, productAgentListSchema } from '@tasuke/contracts';
import type { ListProductAgentsQuery, ProductAgentList } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { ListProductAgents } from '../../application/list-product-agents.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';
import { avatarWireOf } from './agent-avatar.wire.js';

/** The id of a product in a path. Any text up to a bound: what is not a product's id is refused by the use case, never repeated. */
const productPath = z.object({ productId: z.string().min(1).max(100) });
type ProductPath = z.infer<typeof productPath>;

/**
 * The directory of the agents of a product over HTTP (ADR-0038): a reduced read for the members of the product, apart from `/v1/agents` (the administrators' view, ADR-0036),
 * so the shape of that one does not change. An adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err` into a problem
 * (`orProblem`); the use case decides who may (golden rule 9).
 */
@Controller({ path: 'products', version: '1' })
export class ProductAgentsController {
  constructor(private readonly listProductAgents: ListProductAgents) {}

  /**
   * The agents that hold a role in the product, newest first, a page at a time: id, display name, image and whether they are active, nothing else. Any agent with a role in THIS
   * product; 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED` to anybody else (a tenant admin without a role included) before it is known whether the product exists.
   */
  @Get(':productId/agents')
  @UseGuards(AgentAuthGuard)
  @ApiOk(productAgentListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @Query({ schema: listProductAgentsQuerySchema }) query: ListProductAgentsQuery, @CurrentActor() actor: AgentActorRef): Promise<ProductAgentList> {
    const page = orProblem(
      await this.listProductAgents.execute({
        actor,
        productId: path.productId,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map((row) => ({ ...row, avatar: avatarWireOf(row.id, row.avatar) })), nextCursor: page.nextCursor };
  }
}
