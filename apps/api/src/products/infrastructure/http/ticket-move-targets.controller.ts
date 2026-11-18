import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ticketMoveTargetListSchema, ticketMoveTargetsQuerySchema } from '@tasuke/contracts';
import type { TicketMoveTargetList, TicketMoveTargetsQuery } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListTicketMoveTargets } from '../../application/list-ticket-move-targets.js';

/**
 * The destinations of a move over HTTP (ADR-0095 section 2): the products of the organization a ticket may be moved to. The guard only authenticates an agent (golden
 * rule 9); the use case decides that any agent of the organization reads them, even one without a role in those products.
 */
@Controller({ path: 'ticket-move-targets', version: '1' })
export class TicketMoveTargetsController {
  constructor(private readonly listTicketMoveTargets: ListTicketMoveTargets) {}

  /**
   * The products that take tickets, by name, each with its active topics by level and by name within a level. Not paged: there are a handful. With `groupId`,
   * the group a ticket entered through (ADR-0116 §13), only the current members of that group.
   */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketMoveTargetListSchema)
  @ApiProblems(401, 403, 422, 500) // 403: an agent of a suspended organization (F17); 422: a groupId that is not an id
  async list(@Query({ schema: ticketMoveTargetsQuerySchema }) query: TicketMoveTargetsQuery, @CurrentActor() actor: AgentActorRef): Promise<TicketMoveTargetList> {
    const { items } = orProblem(await this.listTicketMoveTargets.execute({ actor, ...(query.groupId === undefined ? {} : { groupId: query.groupId }) }));
    return { items: items.map((target) => ({ id: target.id, name: target.name, topics: target.topics.map((topic) => ({ ...topic })) })) };
  }
}
