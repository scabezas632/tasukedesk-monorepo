import { Body, Controller, Get, Header, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { createPersonalAccessTokenRequestSchema, listMyPersonalAccessTokensQuerySchema, myPersonalAccessTokenListSchema, personalAccessTokenCreatedSchema } from '@tasuke/contracts';
import type { CreatePersonalAccessTokenRequest, ListMyPersonalAccessTokensQuery, MyPersonalAccessTokenList, PersonalAccessTokenCreated } from '@tasuke/contracts';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { CreatePersonalAccessToken } from '../../application/create-personal-access-token.js';
import { ListMyPersonalAccessTokens } from '../../application/list-personal-access-tokens.js';
import type { PersonalAccessTokenSwitch } from '../../application/ports/personal-access-token-switch.js';
import { RevokeMyPersonalAccessToken } from '../../application/revoke-personal-access-token.js';
import { PERSONAL_ACCESS_TOKEN_SWITCH } from '../../personal-access-token.tokens.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';
import { personalAccessTokenPath, personalAccessTokenView } from './personal-access-tokens.wire.js';
import type { PersonalAccessTokenPath } from './personal-access-tokens.wire.js';

/**
 * An agent's own personal access tokens over HTTP (ADR-0131 §4, §8, golden rule 10): every route is an agent's (a Tasuke access token, from the panel) and the use case decides
 * (golden rule 9): a token can never create, list or revoke tokens, so a leaked one cannot fabricate another. An adapter that translates a request into a command with an
 * identified actor (golden rule 3) and an `Err` into a problem (`orProblem`). The plaintext token is the one thing here that must never be repeated: it is in the answer of the
 * creation and nowhere else (not in a list, an event, the audit trail, an error or a log line), and nothing in this file logs.
 */
@Controller({ path: 'me/personal-access-tokens', version: '1' })
export class PersonalAccessTokensOwnController {
  constructor(
    private readonly createToken: CreatePersonalAccessToken,
    private readonly listTokens: ListMyPersonalAccessTokens,
    private readonly revokeToken: RevokeMyPersonalAccessToken,
    @Inject(PERSONAL_ACCESS_TOKEN_SWITCH) private readonly organizationSwitch: PersonalAccessTokenSwitch,
  ) {}

  /**
   * A token for the signed-in agent, with the name it gives it and a lifetime of 30, 90 (the default) or 365 days, or none. 201 answers its id and the PLAINTEXT token, once: only
   * the hash is stored, so the answer is never cached (`no-store`) and a lost token is revoked and replaced. 409 while the organization has the tokens off (`PERSONAL_ACCESS_TOKENS_DISABLED`)
   * and at ten active ones (`PERSONAL_ACCESS_TOKEN_LIMIT_REACHED`); 403 to a personal access token.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  @UseGuards(AgentAuthGuard)
  @ApiOk(personalAccessTokenCreatedSchema, { status: 201, description: 'The token was created. The `token` is its plaintext and exists ONLY in this response' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createPersonalAccessTokenRequestSchema }) body: CreatePersonalAccessTokenRequest, @CurrentActor() actor: AgentActorRef): Promise<PersonalAccessTokenCreated> {
    const made = orProblem(await this.createToken.execute({ actor, name: body.name, ...(body.expiresInDays === undefined ? {} : { expiresInDays: body.expiresInDays }) }));
    return { id: made.personalAccessTokenId, token: made.token, prefix: made.prefix, expiresAt: made.expiresAt?.toISOString() ?? null };
  }

  /**
   * The agent's own tokens, newest first, a page at a time, revoked and expired ones included, and whether the organization lets its agents create tokens now (`enabled`).
   * It works with the switch off, so people can see and clean up what they hold. Never a secret.
   */
  @Get()
  @Header('Cache-Control', 'no-store')
  @UseGuards(AgentAuthGuard)
  @ApiOk(myPersonalAccessTokenListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listMyPersonalAccessTokensQuerySchema }) query: ListMyPersonalAccessTokensQuery, @CurrentActor() actor: AgentActorRef): Promise<MyPersonalAccessTokenList> {
    const page = orProblem(await this.listTokens.execute({ actor, ...(query.limit === undefined ? {} : { limit: query.limit }), ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }));
    return { enabled: await this.organizationSwitch.isOn(), items: page.items.map(personalAccessTokenView), nextCursor: page.nextCursor };
  }

  /**
   * The token stops authenticating at the next call (the generic 401) and stays in the list with the instant it was revoked. Idempotent: revoking a revoked token writes nothing.
   * 404 for the token of another agent and for an id that is no token, so the answer is no oracle for other people's ids. It works with the switch off.
   */
  @Post(':id/revocation')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The token is revoked' })
  @ApiProblems(401, 403, 404, 422, 500)
  async revoke(@Param({ schema: personalAccessTokenPath }) path: PersonalAccessTokenPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeToken.execute({ actor, personalAccessTokenId: path.id }));
  }
}
