import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { configureMcpReplyLimitRequestSchema, mcpReplyLimitSchema } from '@tasuke/contracts';
import type { ConfigureMcpReplyLimitRequest, McpReplyLimit } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureMcpReplyLimit, GetMcpReplyLimit } from '../../application/mcp-reply-limit.js';
import type { McpReplyLimitView } from '../../application/mcp-reply-limit.js';

/**
 * ADR-0153 §7: the maximum of replies per agent per hour that MCP clients may send, on the panel's «Asistentes de IA» (the use cases decide who: golden rule 9).
 * A setting of the organization in both install modes, like the MCP clients it sits next to. Never cached by a client.
 */
@Controller({ path: 'mcp-reply-limit', version: '1' })
@UseGuards(AgentAuthGuard)
export class McpReplyLimitController {
  constructor(
    private readonly getLimit: GetMcpReplyLimit,
    private readonly configureLimit: ConfigureMcpReplyLimit,
  ) {}

  /** The limit, 20 while the organization never set it. The organization administrator and any PRODUCT_ADMIN read it. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpReplyLimitSchema, { description: 'The maximum of replies per agent per hour that MCP clients may send: 20 while it was never set' })
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<McpReplyLimit> {
    return limitOf(orProblem(await this.getLimit.execute({ actor })));
  }

  /** Sets the limit, a whole number from 1 to 100 (TENANT_ADMIN only, audited). Idempotent. A change applies from the next call. */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpReplyLimitSchema, { description: 'The limit as it is now' })
  @ApiProblems(401, 403, 422, 500)
  async configure(@Body({ schema: configureMcpReplyLimitRequestSchema }) body: ConfigureMcpReplyLimitRequest, @CurrentActor() actor: AgentActorRef): Promise<McpReplyLimit> {
    return limitOf(orProblem(await this.configureLimit.execute({ actor, perHour: body.perHour })));
  }
}

const limitOf = (view: McpReplyLimitView): McpReplyLimit => ({ perHour: view.perHour, updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString() });
