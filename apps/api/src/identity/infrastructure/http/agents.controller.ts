import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { agentListSchema, agentSchema, listAgentsQuerySchema } from '@tasuke/contracts';
import type { Agent, AgentList, ListAgentsQuery } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { GetAgent } from '../../application/get-agent.js';
import { ListAgents } from '../../application/list-agents.js';
import type { AgentRow } from '../../application/ports/agent.reader.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';

/** The id of an agent in a path. Any text up to a bound: what is not an agent's id is "not found" (404), the same as an id that does not exist. */
const agentPath = z.object({ id: z.string().min(1).max(100) });
type AgentPath = z.infer<typeof agentPath>;

/** The wire shape of a row. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (row: AgentRow): Agent => ({ ...row, memberships: row.memberships.map((m) => ({ ...m })), identities: row.identities.map((i) => ({ ...i })) });

/**
 * The administration of agents over HTTP (ADR-0016, ADR-0017): platform administration, so every route is an agent's (a Tasuke access token) and the use case decides
 * who may (golden rule 9): the guard only authenticates. An adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem (`orProblem`); nothing here knows a rule of the domain. What is read has no personal data: see `agentSchema`.
 */
@Controller({ path: 'agents', version: '1' })
export class AgentsController {
  constructor(
    private readonly listAgents: ListAgents,
    private readonly getAgent: GetAgent,
  ) {}

  /** The agents, newest first, a page at a time, optionally those that hold a role in a product. Platform admins only: 403 for any other agent. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listAgentsQuerySchema }) query: ListAgentsQuery, @CurrentActor() actor: AgentActorRef): Promise<AgentList> {
    const page = orProblem(
      await this.listAgents.execute({
        actor,
        ...(query.productId === undefined ? {} : { productId: query.productId }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(toWire), nextCursor: page.nextCursor };
  }

  /** One agent. Platform admins only; the id may be spelled in any case, and what is not an agent's id is a 404. */
  @Get(':id')
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async get(@Param({ schema: agentPath }) path: AgentPath, @CurrentActor() actor: AgentActorRef): Promise<Agent> {
    return toWire(orProblem(await this.getAgent.execute({ actor, agentId: path.id })));
  }
}
