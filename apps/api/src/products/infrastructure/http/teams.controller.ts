import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { createTeamRequestSchema, listTeamsQuerySchema, teamCreatedSchema, teamListSchema, teamSchema } from '@tasuke/contracts';
import type { CreateTeamRequest, ListTeamsQuery, Team, TeamCreated, TeamList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CreateTeam } from '../../application/create-team.js';
import { GetTeam } from '../../application/get-team.js';
import { ListTeams } from '../../application/list-teams.js';
import type { TeamRow } from '../../application/ports/team.reader.js';
import { productPath } from './products.controller.js';
import type { ProductPath } from './products.controller.js';

/** The id of a team in a path. Any text up to a bound: what is not a team's id is "not found" (404), the same as an id that does not exist. */
const teamPath = z.object({ teamId: z.string().min(1).max(100) });
type TeamPath = z.infer<typeof teamPath>;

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
}
