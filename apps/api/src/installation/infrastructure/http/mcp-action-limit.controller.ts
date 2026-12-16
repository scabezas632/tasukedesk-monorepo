import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { configureMcpActionLimitRequestSchema, mcpActionLimitSchema } from '@tasuke/contracts';
import type { ConfigureMcpActionLimitRequest, McpActionLimit } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureMcpActionLimit, GetMcpActionLimit } from '../../application/mcp-action-limit.js';
import type { McpActionLimitView } from '../../application/mcp-action-limit.js';

/**
 * ADR-0156 §10: the maximum of modifications per agent per hour that MCP clients may make, on the panel's «Asistentes de IA» (the use cases decide who: golden rule 9).
 * A setting of the organization in both install modes, like the MCP clients it sits next to and the reply limit apart from it. Never cached by a client.
 */
@Controller({ path: 'mcp-action-limit', version: '1' })
@UseGuards(AgentAuthGuard)
export class McpActionLimitController {
  constructor(
    private readonly getLimit: GetMcpActionLimit,
    private readonly configureLimit: ConfigureMcpActionLimit,
  ) {}

  /** The limit, 60 while the organization never set it. The organization administrator and any PRODUCT_ADMIN read it. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpActionLimitSchema, { description: 'The maximum of modifications per agent per hour that MCP clients may make: 60 while it was never set' })
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<McpActionLimit> {
    return limitOf(orProblem(await this.getLimit.execute({ actor })));
  }

  /** Sets the limit, a whole number from 1 to 500 (TENANT_ADMIN only, audited). Idempotent. A change applies from the next call. */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpActionLimitSchema, { description: 'The limit as it is now' })
  @ApiProblems(401, 403, 422, 500)
  async configure(@Body({ schema: configureMcpActionLimitRequestSchema }) body: ConfigureMcpActionLimitRequest, @CurrentActor() actor: AgentActorRef): Promise<McpActionLimit> {
    return limitOf(orProblem(await this.configureLimit.execute({ actor, perHour: body.perHour })));
  }
}

const limitOf = (view: McpActionLimitView): McpActionLimit => ({ perHour: view.perHour, updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString() });
