import { Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { adminPersonalAccessTokenListSchema, listPersonalAccessTokensQuerySchema } from '@tasuke/contracts';
import type { AdminPersonalAccessTokenList, ListPersonalAccessTokensQuery } from '@tasuke/contracts';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { ListPersonalAccessTokens } from '../../application/list-personal-access-tokens.js';
import { RevokePersonalAccessToken } from '../../application/revoke-personal-access-token.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';
import { personalAccessTokenPath, personalAccessTokenView } from './personal-access-tokens.wire.js';
import type { PersonalAccessTokenPath } from './personal-access-tokens.wire.js';

/**
 * The administration of every agent's personal access tokens over HTTP (ADR-0131 §4, §8): the organization administrator's (TENANT_ADMIN, decided by the use case: golden rule 9),
 * and never through a personal access token. The administrator sees whose each token is, its name, prefix and dates, and revokes any; never a secret. Nothing in this file logs.
 */
@Controller({ path: 'personal-access-tokens', version: '1' })
@UseGuards(AgentAuthGuard)
export class PersonalAccessTokensController {
  constructor(
    private readonly listTokens: ListPersonalAccessTokens,
    private readonly revokeToken: RevokePersonalAccessToken,
  ) {}

  /** The tokens of every agent of the organization, or of one (`agentId`), newest first, a page at a time. It works with the switch off. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(adminPersonalAccessTokenListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listPersonalAccessTokensQuerySchema }) query: ListPersonalAccessTokensQuery, @CurrentActor() actor: AgentActorRef): Promise<AdminPersonalAccessTokenList> {
    const page = orProblem(
      await this.listTokens.execute({
        actor,
        ...(query.agentId === undefined ? {} : { agentId: query.agentId }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return { items: page.items.map((row) => ({ ...personalAccessTokenView(row), agentId: row.agentId })), nextCursor: page.nextCursor };
  }

  /** Revokes the token of any agent: it stops authenticating at the next call and stays listed with its instant. Idempotent. 404 for an id that is no token. */
  @Post(':id/revocation')
  @ApiNoContent({ description: 'The token is revoked' })
  @ApiProblems(401, 403, 404, 422, 500)
  async revoke(@Param({ schema: personalAccessTokenPath }) path: PersonalAccessTokenPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeToken.execute({ actor, personalAccessTokenId: path.id }));
  }
}
