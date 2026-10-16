import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { addTeamMemberRequestSchema, changeTeamLevelRequestSchema, createTeamRequestSchema, listTeamsQuerySchema, renameTeamRequestSchema, teamCreatedSchema, teamListSchema, teamSchema } from '@tasuke/contracts';
import type { AddTeamMemberRequest, ChangeTeamLevelRequest, CreateTeamRequest, ListTeamsQuery, RenameTeamRequest, Team, TeamCreated, TeamList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AddTeamMember } from '../../application/add-team-member.js';
import { ChangeTeamLevel } from '../../application/change-team-level.js';
import { CreateTeam } from '../../application/create-team.js';
import { GetTeam } from '../../application/get-team.js';
import { ListTeams } from '../../application/list-teams.js';
import type { TeamRow } from '../../application/ports/team.reader.js';
import { RemoveTeamMember } from '../../application/remove-team-member.js';
import { RenameTeam } from '../../application/rename-team.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The id of a team in a path. Any text up to a bound: what is not a team's id is "not found" (404), the same as an id that does not exist. */
const teamPath = z.object({ teamId: z.string().min(1).max(100) });
type TeamPath = z.infer<typeof teamPath>;
/** The ids of a team and of one of its members in a path: any text up to a bound; what is not the id of a team is a 404 TEAM_NOT_FOUND (checked first), and an agent that is not a member is a 404 TEAM_MEMBER_NOT_FOUND. */
const memberPath = z.object({ teamId: z.string().min(1).max(100), agentId: z.string().min(1).max(100) });
type MemberPath = z.infer<typeof memberPath>;

/** The wire shape of a row. The response schema (`@ApiOk`) is an allowlist and strips what it does not declare, so the shapes cannot drift apart unnoticed. */
const toWire = (row: TeamRow): Team => ({ ...row, memberIds: [...row.memberIds] });

/**
 * The teams over HTTP (ADR-0016, ADR-0017, ADR-0019, ADR-0025): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule 9): the
 * PRODUCT_ADMIN of the product (the platform mark does not run a product it has no membership in). The teams of a product are created and listed under it; a team is read
 * by its own id, which derives its product (the use cases are keyed by it). Nothing here knows a rule of the domain.
 */
@Controller({ version: '1' })
export class TeamsController {
  constructor(
    private readonly createTeam: CreateTeam,
    private readonly listTeams: ListTeams,
    private readonly getTeam: GetTeam,
    private readonly addTeamMember: AddTeamMember,
    private readonly removeTeamMember: RemoveTeamMember,
    private readonly changeTeamLevel: ChangeTeamLevel,
    private readonly renameTeam: RenameTeam,
  ) {}

  /**
   * ADR-0025: a PRODUCT_ADMIN creates a team of the product, at level 1 (the help desk, of which a product has exactly one: 409 `HELP_DESK_ALREADY_EXISTS`) or at 2 or more
   * (specialists, without limit). The team starts with no member. A product takes tickets once it has its level-1 team (ADR-0020).
   */
  @Post('products/:productId/teams')
  @UseGuards(AgentAuthGuard)
  @ApiOk(teamCreatedSchema, { status: 201, description: 'The team was created, without members' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Param({ schema: productPath }) path: ProductPath, @Body({ schema: createTeamRequestSchema }) body: CreateTeamRequest, @CurrentActor() actor: AgentActorRef): Promise<TeamCreated> {
    const { teamId } = orProblem(await this.createTeam.execute({ actor, productId: path.productId, name: body.name, level: body.level }));
    return { id: teamId };
  }

  /** The teams of the product, newest first, a page at a time, with their members by agent id. The PRODUCT_ADMIN of the product only: 403 to anybody else, whether the product exists or not. */
  @Get('products/:productId/teams')
  @UseGuards(AgentAuthGuard)
  @ApiOk(teamListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Param({ schema: productPath }) path: ProductPath, @Query({ schema: listTeamsQuerySchema }) query: ListTeamsQuery, @CurrentActor() actor: AgentActorRef): Promise<TeamList> {
    const page = orProblem(
      await this.listTeams.execute({
        actor,
        productId: path.productId,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map(toWire), nextCursor: page.nextCursor };
  }

  /** One team, by its id (any spelling; what is not a team's id is a 404). The PRODUCT_ADMIN of its product only. */
  @Get('teams/:teamId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(teamSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async get(@Param({ schema: teamPath }) path: TeamPath, @CurrentActor() actor: AgentActorRef): Promise<Team> {
    return toWire(orProblem(await this.getTeam.execute({ actor, teamId: path.teamId })));
  }

  /**
   * ADR-0017: a PRODUCT_ADMIN adds an agent to the team. The agent must hold at least AGENT in the product of the team: 422 `MEMBER_NOT_IN_PRODUCT`, the same answer for an agent
   * that does not exist or is inactive (no more is said about who exists). 409 `TEAM_MEMBER_ALREADY_EXISTS` when it already belongs. The ids may be spelled in any case.
   */
  @Post('teams/:teamId/members')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent is a member of the team' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async addMember(@Param({ schema: teamPath }) path: TeamPath, @Body({ schema: addTeamMemberRequestSchema }) body: AddTeamMemberRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.addTeamMember.execute({ actor, teamId: path.teamId, agentId: body.agentId }));
  }

  /** ADR-0017: a PRODUCT_ADMIN removes a member from the team. 404 `TEAM_MEMBER_NOT_FOUND` when the agent does not belong to it. */
  @Delete('teams/:teamId/members/:agentId')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The agent is not a member of the team' })
  @ApiProblems(401, 403, 404, 422, 500)
  async removeMember(@Param({ schema: memberPath }) path: MemberPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeTeamMember.execute({ actor, teamId: path.teamId, agentId: path.agentId }));
  }

  /**
   * ADR-0025: a PRODUCT_ADMIN moves the team to another level. Level 1 is the help desk, of which a product has exactly one (409 `HELP_DESK_ALREADY_EXISTS`); a help desk that
   * owns tickets cannot leave level 1 (409 `TEAM_OWNS_TICKETS`). The same level is a no-op (204, nothing written).
   */
  @Put('teams/:teamId/level')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The team is at that level' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async changeLevel(@Param({ schema: teamPath }) path: TeamPath, @Body({ schema: changeTeamLevelRequestSchema }) body: ChangeTeamLevelRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeTeamLevel.execute({ actor, teamId: path.teamId, level: body.level }));
  }

  /** A PRODUCT_ADMIN of the team's product renames it, with the rules of the name at creation (422 `INVALID_TEAM_DATA` naming `name`). The same name writes nothing; audited with ids only. */
  @Put('teams/:teamId/name')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The team has that name' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rename(@Param({ schema: teamPath }) path: TeamPath, @Body({ schema: renameTeamRequestSchema }) body: RenameTeamRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.renameTeam.execute({ actor, teamId: path.teamId, name: body.name }));
  }
}
