import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { configureMcpContentDelegationRequestSchema, mcpContentDelegationSchema } from '@tasuke/contracts';
import type { ConfigureMcpContentDelegationRequest, McpContentDelegation } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureMcpContentDelegation, GetMcpContentDelegation } from '../../application/mcp-content-delegation.js';
import type { McpContentDelegationView } from '../../application/mcp-content-delegation.js';

/**
 * ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their own products on and off, on the panel's «Asistentes de IA» (the use cases decide who:
 * golden rule 9). A setting of the organization in both install modes, like the MCP clients it sits next to. Never cached by a client.
 */
@Controller({ path: 'mcp-content-delegation', version: '1' })
@UseGuards(AgentAuthGuard)
export class McpContentDelegationController {
  constructor(
    private readonly getDelegation: GetMcpContentDelegation,
    private readonly configureDelegation: ConfigureMcpContentDelegation,
  ) {}

  /** The flag, off while the organization never set it. The organization administrator and any PRODUCT_ADMIN read it. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpContentDelegationSchema, { description: 'Whether a PRODUCT_ADMIN may turn the MCP content of their own products on and off: off while it was never set' })
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<McpContentDelegation> {
    return delegationOf(orProblem(await this.getDelegation.execute({ actor })));
  }

  /** Sets the flag (TENANT_ADMIN only, audited). Idempotent. Withdrawing it leaves the switches of the products as they are. */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpContentDelegationSchema, { description: 'The flag as it is now' })
  @ApiProblems(401, 403, 422, 500)
  async configure(@Body({ schema: configureMcpContentDelegationRequestSchema }) body: ConfigureMcpContentDelegationRequest, @CurrentActor() actor: AgentActorRef): Promise<McpContentDelegation> {
    return delegationOf(orProblem(await this.configureDelegation.execute({ actor, productAdminsMayConfigure: body.productAdminsMayConfigure })));
  }
}

const delegationOf = (view: McpContentDelegationView): McpContentDelegation => ({
  productAdminsMayConfigure: view.productAdminsMayConfigure,
  updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString(),
});
