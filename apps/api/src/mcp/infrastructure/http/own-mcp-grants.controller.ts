import { Controller, Delete, Get, Header, Param, UseGuards } from '@nestjs/common';
import { ownMcpGrantPathSchema, ownMcpGrantsSchema } from '@tasuke/contracts';
import type { OwnMcpGrantPath, OwnMcpGrants } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListOwnMcpGrants, RevokeOwnMcpGrant } from '../../application/own-mcp-grants.js';

/**
 * ADR-0103 §7, «IAs conectadas» in the agent's profile (ADR-0102): the agent's own OAuth grants of MCP clients, and their revocation. Agent tokens only
 * (`AgentAuthGuard`: an MCP access token, a customer token or an API key is a 401, golden rule 10); the actor is the only filter (golden rule 9).
 */
@Controller({ path: 'me/mcp-grants', version: '1' })
@UseGuards(AgentAuthGuard)
export class OwnMcpGrantsController {
  constructor(
    private readonly listOwn: ListOwnMcpGrants,
    private readonly revokeOwn: RevokeOwnMcpGrant,
  ) {}

  /** The live grants (not revoked, not expired), newest first. Slackbot is never one: its identity comes from Slack, not from a grant per agent. */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOk(ownMcpGrantsSchema)
  @ApiProblems(401, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<OwnMcpGrants> {
    const grants = orProblem(await this.listOwn.execute({ actor }));
    return {
      items: grants.map((grant) => ({
        id: grant.grantId,
        client: grant.client,
        clientName: grant.clientName,
        connectedAt: grant.connectedAt.toISOString(),
        lastActiveAt: grant.lastActiveAt?.toISOString() ?? null,
      })),
    };
  }

  /**
   * Revokes one of the agent's grants at once: its refresh tokens stop working and the next call of the client to `/v1/mcp` is refused. 404 `MCP_GRANT_NOT_FOUND`
   * for anything that is no live grant of theirs (another agent's, unknown, already revoked or expired). 409 when a refresh kept winning the race (asking again revokes it).
   */
  @Delete(':grantId')
  @ApiNoContent({ description: 'The grant is revoked' })
  @ApiProblems(401, 404, 409, 500)
  async revoke(@Param({ schema: ownMcpGrantPathSchema }) path: OwnMcpGrantPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeOwn.execute({ actor, grantId: path.grantId }));
  }
}
