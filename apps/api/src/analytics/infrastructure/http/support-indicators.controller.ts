import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { supportIndicatorsQuerySchema, supportIndicatorsSchema } from '@tasuke/contracts';
import type { SupportIndicators, SupportIndicatorsQuery } from '@tasuke/contracts';
import { ApiKeyGuard, CurrentService, RequireScopes } from '../../../identity/infrastructure/http/api-key.guard.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetSupportIndicators } from '../../application/get-support-indicators.js';

/**
 * The support indicators over HTTP (ADR-0164), for a server with an API key that holds `analytics:read` (ADR-0016): never a browser, an agent or a customer. The
 * guard authenticates and asks for the scope; the use case asks again (golden rule 9) and takes the product from the key.
 */
@Controller({ path: 'support-indicators', version: '1' })
export class SupportIndicatorsController {
  constructor(private readonly getSupportIndicators: GetSupportIndicators) {}

  /**
   * The support counts of the product of the API key in one finished day of its time zone: created tickets, backlog, satisfaction, and what the help desk, the
   * specialist teams and other products resolved, with how much of it took less than the target (`targetHours`, calendar hours). Counts only, never the content of a ticket. 422
   * `SUPPORT_DAY_NOT_FINISHED` until the day ends; the counts are fed by events, so ask for a day some minutes after it ended.
   */
  @Get()
  @UseGuards(ApiKeyGuard)
  @RequireScopes('analytics:read')
  @ApiOk(supportIndicatorsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Query({ schema: supportIndicatorsQuerySchema }) query: SupportIndicatorsQuery, @CurrentService() actor: ActorRef): Promise<SupportIndicators> {
    const view = orProblem(await this.getSupportIndicators.execute({ actor, ...query }));
    return { ...view, internalRequests: { ...view.internalRequests, byProduct: view.internalRequests.byProduct.map((row) => ({ ...row })) } };
  }
}
