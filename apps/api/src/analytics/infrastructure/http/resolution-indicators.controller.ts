import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { resolutionIndicatorsQuerySchema, resolutionIndicatorsSchema } from '@tasuke/contracts';
import type { ResolutionIndicators, ResolutionIndicatorsQuery } from '@tasuke/contracts';
import { ApiKeyGuard, CurrentService, RequireScopes } from '../../../identity/infrastructure/http/api-key.guard.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetResolutionIndicators } from '../../application/get-resolution-indicators.js';

/**
 * The resolution indicators over HTTP (ADR-0165), for a server with an API key that holds `analytics:read` (ADR-0016): never a browser, an agent or a customer.
 * The guard authenticates and asks for the scope; the use case asks again (golden rule 9) and takes the product from the key.
 */
@Controller({ path: 'resolution-indicators', version: '1' })
export class ResolutionIndicatorsController {
  constructor(private readonly getResolutionIndicators: GetResolutionIndicators) {}

  /**
   * The tickets of the product of the API key first resolved in one finished day of its time zone, in total and by topic: how many, how many met their resolution
   * SLA and how long they spent in each status category until then. `tag` keeps the tickets with any of those tags; `excludeRequestsTo` leaves out the ones with
   * an internal request to that product. Counts only, never the content of a ticket. 422 `SUPPORT_DAY_NOT_FINISHED` until the day ends; the counts are fed by
   * events, so ask for a day some minutes after it ended.
   */
  @Get()
  @UseGuards(ApiKeyGuard)
  @RequireScopes('analytics:read')
  @ApiOk(resolutionIndicatorsSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Query({ schema: resolutionIndicatorsQuerySchema }) query: ResolutionIndicatorsQuery, @CurrentService() actor: ActorRef): Promise<ResolutionIndicators> {
    const view = orProblem(await this.getResolutionIndicators.execute({ actor, ...query }));
    const tally = <T extends (typeof view)['total']>({ timeInStatus, ...row }: T) => ({ ...row, timeInStatus: timeInStatus.map((entry) => ({ ...entry })) });
    return { ...view, total: tally(view.total), byTopic: view.byTopic.map(tally) };
  }
}
