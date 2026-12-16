import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { configureMcpActionsDelegationRequestSchema, mcpActionsDelegationSchema } from '@tasuke/contracts';
import type { ConfigureMcpActionsDelegationRequest, McpActionsDelegation } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureMcpActionsDelegation, GetMcpActionsDelegation } from '../../application/mcp-actions-delegation.js';
import type { McpActionsDelegationView } from '../../application/mcp-actions-delegation.js';

/**
 * ADR-0153 §5: whether a PRODUCT_ADMIN may turn the MCP actions of their own products on and off, on the panel's «Asistentes de IA» (the use cases decide who:
 * golden rule 9). A setting of the organization in both install modes, like the MCP clients it sits next to. Never cached by a client.
 */
@Controller({ path: 'mcp-actions-delegation', version: '1' })
@UseGuards(AgentAuthGuard)
export class McpActionsDelegationController {
  constructor(
    private readonly getDelegation: GetMcpActionsDelegation,
    private readonly configureDelegation: ConfigureMcpActionsDelegation,
  ) {}

  /** The flag, off while the organization never set it. The organization administrator and any PRODUCT_ADMIN read it. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpActionsDelegationSchema, { description: 'Whether a PRODUCT_ADMIN may turn the MCP actions of their own products on and off: off while it was never set' })
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<McpActionsDelegation> {
    return delegationOf(orProblem(await this.getDelegation.execute({ actor })));
  }

  /** Sets the flag (TENANT_ADMIN only, audited). Idempotent. Withdrawing it leaves the switches of the products as they are. */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpActionsDelegationSchema, { description: 'The flag as it is now' })
  @ApiProblems(401, 403, 422, 500)
  async configure(@Body({ schema: configureMcpActionsDelegationRequestSchema }) body: ConfigureMcpActionsDelegationRequest, @CurrentActor() actor: AgentActorRef): Promise<McpActionsDelegation> {
    return delegationOf(orProblem(await this.configureDelegation.execute({ actor, productAdminsMayConfigure: body.productAdminsMayConfigure })));
  }
}

const delegationOf = (view: McpActionsDelegationView): McpActionsDelegation => ({
  productAdminsMayConfigure: view.productAdminsMayConfigure,
  updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString(),
});
