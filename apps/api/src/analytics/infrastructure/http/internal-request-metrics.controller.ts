import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { internalRequestMetricsQuerySchema, internalRequestMetricsSchema } from '@tasuke/contracts';
import type { InternalRequestMetrics, InternalRequestMetricsQuery } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { productPath } from '../../../products/infrastructure/http/products.controller.js';
import type { ProductPath } from '../../../products/infrastructure/http/products.controller.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetInternalRequestMetrics } from '../../application/get-internal-request-metrics.js';

/**
 * The internal request metrics of a product over HTTP (ADR-0110 §6). The guard only authenticates an agent (golden rule 9); the use case decides who reads them:
 * the roles of the product that reach the minimum of its satisfaction report (ADR-0089 §3), never a tenant admin without a role in it.
 */
@Controller({ path: 'products/:productId/internal-request-metrics', version: '1' })
export class InternalRequestMetricsController {
  constructor(private readonly getInternalRequestMetrics: GetInternalRequestMetrics) {}

  /**
   * The tickets of the product that depended on another product in `[from, to)` and the time they waited, in total and by destination product. A stretch waiting on
   * two products counts in both, so the sum by product may exceed the total. Ids and names of products only, never a ticket number or a customer.
   */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(internalRequestMetricsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(
    @Param({ schema: productPath }) path: ProductPath,
    @Query({ schema: internalRequestMetricsQuerySchema }) query: InternalRequestMetricsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<InternalRequestMetrics> {
    const view = orProblem(await this.getInternalRequestMetrics.execute({ actor, productId: path.productId, from: new Date(query.from), to: new Date(query.to) }));
    return { ...view, byProduct: view.byProduct.map((row) => ({ ...row })) };
  }
}
