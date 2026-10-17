import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { escalationQueueSchema, listMyEscalationsQuerySchema } from '@tasuke/contracts';
import type { EscalationQueue, ListMyEscalationsQuery } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListMyHelpDeskEscalations } from '../../application/escalation-queries.js';
import { summaryToWire } from './escalation-wire.js';

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062) under `/v1/me`: the escalations of the tickets the agent works as help desk, the open ones waiting for information
 * first, each group by SLA urgency, and the closed ones the agent opened, the most recently closed first. The agent guard authenticates; the use case decides
 * the view and which escalations the agent's CURRENT help desk teams own (golden rule 9). Rows carry no text, like a team's queue (golden rule 2).
 */
@Controller({ path: 'me/escalations', version: '1' })
@UseGuards(AgentAuthGuard)
export class MyEscalationsController {
  constructor(private readonly listMine: ListMyHelpDeskEscalations) {}

  /**
   * `scope=all` (the default: every ticket of the agent's help desk teams), `assigned` (the tickets assigned to the agent) or `opened` (the escalations the
   * agent opened, with `state=open`, the default, or `closed`), a page at a time. A state with another view, or a cursor of another view or state, is a 422.
   */
  @Get()
  @ApiOk(escalationQueueSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listMyEscalationsQuerySchema }) query: ListMyEscalationsQuery, @CurrentActor() actor: AgentActorRef): Promise<EscalationQueue> {
    const page = orProblem(await this.listMine.execute({ actor, scope: query.scope, state: query.state, limit: query.limit, cursor: query.cursor }));
    return { items: page.items.map(summaryToWire), nextCursor: page.nextCursor };
  }
}
