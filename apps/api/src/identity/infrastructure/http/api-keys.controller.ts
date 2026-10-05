import { Body, Controller, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { apiKeyCreatedSchema, apiKeyListSchema, createApiKeyRequestSchema, listApiKeysQuerySchema } from '@tasuke/contracts';
import type { ApiKeyCreated, ApiKeyList, CreateApiKeyRequest, ListApiKeysQuery } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { CreateApiKey } from '../../application/create-api-key.js';
import { ListApiKeys } from '../../application/list-api-keys.js';
import { RevokeApiKey } from '../../application/revoke-api-key.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';

/** The id of a key in a path. Any text up to a bound: what is not a key's id is "not found" (404), the same as an id that does not exist. */
const apiKeyPath = z.object({ id: z.string().min(1).max(100) });
type ApiKeyPath = z.infer<typeof apiKeyPath>;

/**
 * The administration of service API keys over HTTP (ADR-0016, ADR-0017, golden rule 10): platform administration, so every route is an agent's (a Tasuke access token) and
 * the use case decides who may (golden rule 9): the guard only authenticates, and an API key can never create, read or revoke keys. An adapter that translates a request
 * into a command with an identified actor (golden rule 3) and an `Err` into a problem (`orProblem`). The secret is the one thing here that must never be repeated: it is in
 * the answer of the creation and nowhere else (not in a list, an event, the audit trail or a log line), and nothing in this file logs.
 */
@Controller({ path: 'api-keys', version: '1' })
export class ApiKeysController {
  constructor(
    private readonly createApiKey: CreateApiKey,
    private readonly listApiKeys: ListApiKeys,
    private readonly revokeApiKey: RevokeApiKey,
  ) {}

  /**
   * A key of one product (it must exist) with one to three scopes of the closed catalog. 201 answers its id and the PLAINTEXT key, once: only the hash is stored, and it is
   * never shown again, so the answer is never cached (`no-store`) and whoever creates the key has to keep it; a lost key is revoked and replaced. 403 to any agent that is not
   * a platform admin (a PRODUCT_ADMIN included) and 401 to an API key.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  @UseGuards(AgentAuthGuard)
  @ApiOk(apiKeyCreatedSchema, { status: 201, description: 'The key was created. The `key` is its plaintext and exists ONLY in this response' })
  @ApiProblems(401, 403, 422, 500)
  async create(@Body({ schema: createApiKeyRequestSchema }) body: CreateApiKeyRequest, @CurrentActor() actor: AgentActorRef): Promise<ApiKeyCreated> {
    const { apiKeyId, key } = orProblem(await this.createApiKey.execute({ actor, productId: body.productId, label: body.label, scopes: body.scopes }));
    return { id: apiKeyId, key };
  }

  /** The keys, newest first, a page at a time, optionally those of a product: what they are for, their scopes and prefix, when they were last used and revoked. Never a secret. */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(apiKeyListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listApiKeysQuerySchema }) query: ListApiKeysQuery, @CurrentActor() actor: AgentActorRef): Promise<ApiKeyList> {
    const page = orProblem(
      await this.listApiKeys.execute({
        actor,
        ...(query.productId === undefined ? {} : { productId: query.productId }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return {
      items: page.items.map((row) => ({ ...row, scopes: [...row.scopes], createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null, revokedAt: row.revokedAt?.toISOString() ?? null })),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * The key stops authenticating at once (the generic 401, whatever the reason), and stays in the list with the instant it was revoked. A key is revoked, never edited:
   * rotating is creating the new one, moving the caller and revoking the old. Idempotent: revoking a revoked key writes nothing. 404 for a key that does not exist (to a platform admin only).
   */
  @Post(':id/revocation')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The key is revoked' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async revoke(@Param({ schema: apiKeyPath }) path: ApiKeyPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeApiKey.execute({ actor, apiKeyId: path.id }));
  }
}
