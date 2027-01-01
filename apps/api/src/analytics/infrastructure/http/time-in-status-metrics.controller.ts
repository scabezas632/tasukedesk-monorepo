import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { timeInStatusMetricsQuerySchema, timeInStatusMetricsSchema } from '@tasuke/contracts';
import { ApiOperation } from '@nestjs/swagger';
import type { TimeInStatusMetrics, TimeInStatusMetricsQuery } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { productPath } from '../../../products/infrastructure/http/products.controller.js';
import type { ProductPath } from '../../../products/infrastructure/http/products.controller.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetTimeInStatusMetrics } from '../../application/get-time-in-status-metrics.js';

/**
 * The time in each status of a product over HTTP (ADR-0114). The guard only authenticates an agent (golden rule 9); the use case decides who reads it: the roles of
 * the product that reach the minimum of its own time in status setting, never a tenant admin without a role in it.
 */
@Controller({ path: 'products/:productId/time-in-status-metrics', version: '1' })
export class TimeInStatusMetricsController {
  constructor(private readonly getTimeInStatusMetrics: GetTimeInStatusMetrics) {}

  /**
   * The time the tickets of the product spent in each status in `[from, to)`, by category with the drill-down by status, in wall-clock and business seconds (the
   * product's calendar now). Ids and figures only. `groupId` and `aliasId` keep only the tickets that entered through that group or alias (ADR-0116 §15). A
   * period that holds too many tickets is a 422 on `from`. Deprecated (ADR-0192 §8): the cards of the report dashboards give the same figures.
   */
  @Get()
  @ApiOperation({ deprecated: true, summary: 'Legacy time in status report of a product (see the report dashboards)' })
  @UseGuards(AgentAuthGuard)
  @ApiOk(timeInStatusMetricsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(
    @Param({ schema: productPath }) path: ProductPath,
    @Query({ schema: timeInStatusMetricsQuerySchema }) query: TimeInStatusMetricsQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<TimeInStatusMetrics> {
    const view = orProblem(
      await this.getTimeInStatusMetrics.execute({ actor, productId: path.productId, from: new Date(query.from), to: new Date(query.to), groupId: query.groupId, aliasId: query.aliasId }),
    );
    return { ...view, categories: view.categories.map((category) => ({ ...category, statuses: category.statuses.map((status) => ({ ...status })) })) };
  }
}
