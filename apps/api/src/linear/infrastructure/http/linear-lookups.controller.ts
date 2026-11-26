import { Controller, Get, Header, Param, UseGuards } from '@nestjs/common';
import { linearProjectListSchema, linearTeamListSchema, linearWorkflowStateListSchema } from '@tasuke/contracts';
import type { LinearProjectList, LinearTeamList, LinearWorkflowStateList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListLinearProjects, ListLinearTeams, ListLinearWorkflowStates } from '../../application/linear-lookups.js';

const teamPath = z.object({ teamId: z.string().min(1).max(100) });

/**
 * What the panel offers to link a product to the organization's Linear workspace (ADR-0124 §1, §6): its teams, a team's projects and a team's workflow
 * states, read live from Linear. For a product administrator or the organization administrator (the use cases decide, golden rule 9). 409
 * `LINEAR_NOT_CONNECTED` / `LINEAR_CONNECTION_REVOKED` without a working connection, 503 `LINEAR_UNAVAILABLE` (rate limit or outage), 502 for an answer
 * Linear should not give. Never cached: the workspace changes at Linear.
 */
@Controller({ path: 'integrations/linear/teams', version: '1' })
@UseGuards(AgentAuthGuard)
export class LinearLookupsController {
  constructor(
    private readonly listTeams: ListLinearTeams,
    private readonly listProjects: ListLinearProjects,
    private readonly listStates: ListLinearWorkflowStates,
  ) {}

  /** The teams of the workspace, by name. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearTeamListSchema, { description: 'The teams of the connected Linear workspace' })
  @ApiProblems(401, 403, 409, 500, 502, 503)
  async teams(@CurrentActor() actor: AgentActorRef): Promise<LinearTeamList> {
    return { teams: orProblem(await this.listTeams.execute({ actor })).map((team) => ({ ...team })) };
  }

  /** The projects the team reaches, by name; none for a team Linear does not know. */
  @Get(':teamId/projects')
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearProjectListSchema, { description: 'The projects of the Linear team' })
  @ApiProblems(401, 403, 409, 500, 502, 503)
  async projects(@Param({ schema: teamPath }) path: z.infer<typeof teamPath>, @CurrentActor() actor: AgentActorRef): Promise<LinearProjectList> {
    return { projects: orProblem(await this.listProjects.execute({ actor, teamId: path.teamId })).map((project) => ({ ...project })) };
  }

  /** The workflow states of the team, in the team's order; none for a team Linear does not know. */
  @Get(':teamId/states')
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearWorkflowStateListSchema, { description: 'The workflow states of the Linear team' })
  @ApiProblems(401, 403, 409, 500, 502, 503)
  async states(@Param({ schema: teamPath }) path: z.infer<typeof teamPath>, @CurrentActor() actor: AgentActorRef): Promise<LinearWorkflowStateList> {
    return { states: orProblem(await this.listStates.execute({ actor, teamId: path.teamId })).map((state) => ({ ...state })) };
  }
}
