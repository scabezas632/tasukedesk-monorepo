import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { agentCreatedSchema, agentListSchema, agentSchema, linkIdentityRequestSchema, listAgentsQuerySchema, registerAgentRequestSchema } from '@tasuke/contracts';
import type { Agent, AgentCreated, AgentList, LinkIdentityRequest, ListAgentsQuery, RegisterAgentRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { GetAgent } from '../../application/get-agent.js';
import { LinkAgentIdentity } from '../../application/link-agent-identity.js';
import { ListAgents } from '../../application/list-agents.js';
import type { AgentRow } from '../../application/ports/agent.reader.js';
import { RegisterAgent } from '../../application/register-agent.js';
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
    private readonly registerAgent: RegisterAgent,
    private readonly linkAgentIdentity: LinkAgentIdentity,
  ) {}

  /**
   * ADR-0017: a platform admin creates an agent (no auto-provisioning); it starts active, with no role and not a platform admin, and has no identity until one is linked.
   * 201 answers its id. The e-mail goes to the aggregate only (it maps Slack users): it is not answered, audited or logged. 403 to any other agent.
   */
  @Post()
  @UseGuards(AgentAuthGuard)
  @ApiOk(agentCreatedSchema, { status: 201, description: 'The agent was registered' })
  @ApiProblems(401, 403, 422, 500)
  async register(@Body({ schema: registerAgentRequestSchema }) body: RegisterAgentRequest, @CurrentActor() actor: AgentActorRef): Promise<AgentCreated> {
    const { agentId } = orProblem(await this.registerAgent.execute({ actor, displayName: body.displayName, ...(body.email === undefined ? {} : { email: body.email }) }));
    return { id: agentId };
  }

  /**
   * ADR-0016: links who the agent is at an identity provider, so that its token exchange and its guards find it. An identity belongs to one agent only: 409 when it is
   * taken, by the agent itself or by another. The subject is opaque and possibly personal, so it goes in and never comes out (not in a response, an event or a log).
   * Linking another identity to one's own account is allowed (it adds no privilege, ADR-0026).
   */
  @Post(':id/identities')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The identity is linked to the agent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async linkIdentity(@Param({ schema: agentPath }) path: AgentPath, @Body({ schema: linkIdentityRequestSchema }) body: LinkIdentityRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.linkAgentIdentity.execute({ actor, agentId: path.id, provider: body.provider, subject: body.subject }));
  }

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
