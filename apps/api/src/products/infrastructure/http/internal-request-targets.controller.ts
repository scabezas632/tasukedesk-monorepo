import { Controller, Get, UseGuards } from '@nestjs/common';
import { internalRequestTargetListSchema } from '@tasuke/contracts';
import type { InternalRequestTargetList } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListInternalRequestTargets } from '../../application/list-internal-request-targets.js';

/**
 * The targets of an internal request over HTTP (ADR-0110 §2): the products of the organization an agent may open an internal request in. The guard only authenticates
 * an agent (golden rule 9); the use case decides that any agent of the organization reads them, even one without a role in those products.
 */
@Controller({ path: 'internal-request-targets', version: '1' })
export class InternalRequestTargetsController {
  constructor(private readonly listInternalRequestTargets: ListInternalRequestTargets) {}

  /** The active products that receive internal requests, by name, each with its active topics by level and by name within a level. Not paged: there are a handful. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(internalRequestTargetListSchema)
  @ApiProblems(401, 403, 500) // 403: an agent of a suspended organization (F17)
  async list(@CurrentActor() actor: AgentActorRef): Promise<InternalRequestTargetList> {
    const { items } = orProblem(await this.listInternalRequestTargets.execute({ actor }));
    return { items: items.map((target) => ({ id: target.id, name: target.name, topics: target.topics.map((topic) => ({ ...topic })) })) };
  }
}
