import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { configureMcpClientsRequestSchema, mcpClientsSchema } from '@tasuke/contracts';
import type { ConfigureMcpClientsRequest, McpClients } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConfigureMcpClients, GetMcpClients } from '../../application/mcp-clients.js';
import type { McpClientsView } from '../../application/mcp-clients.js';

/**
 * ADR-0103 §6: the MCP clients the organization enables (the panel's «Asistentes de IA»), for its administrator (the use cases decide it: golden rule 9). A
 * setting of the organization in BOTH install modes, so it is not behind `SingleModeGuard`: Claude works without Slack and in the hosted version (§9). Never
 * cached by a client.
 */
@Controller({ path: 'mcp-clients', version: '1' })
@UseGuards(AgentAuthGuard)
export class McpClientsController {
  constructor(
    private readonly getClients: GetMcpClients,
    private readonly configureClients: ConfigureMcpClients,
  ) {}

  /** The enabled clients, none while the organization never set the list. The organization administrator and any PRODUCT_ADMIN read it. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpClientsSchema, { description: 'The MCP clients the organization enables: none while it was never set' })
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<McpClients> {
    return mcpClientsOf(orProblem(await this.getClients.execute({ actor })));
  }

  /**
   * Replaces the list, each client with its four content permissions of ADR-0104 §7 (a kind left out is off; TENANT_ADMIN only, audited with the new list). Idempotent: the list it already has records nothing. 409 `SLACK_NOT_CONNECTED` when it
   * would enable Slackbot while the installation has no Slack app connected, then 409 `SLACK_SIGNING_SECRET_MISSING` while its signing secret is not saved
   * (ADR-0077 §5); keeping or disabling it is always allowed.
   */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpClientsSchema, { description: 'The list as it is now' })
  @ApiProblems(401, 403, 409, 422, 500)
  async configure(@Body({ schema: configureMcpClientsRequestSchema }) body: ConfigureMcpClientsRequest, @CurrentActor() actor: AgentActorRef): Promise<McpClients> {
    return mcpClientsOf(orProblem(await this.configureClients.execute({ actor, clients: body.clients })));
  }
}

const mcpClientsOf = (view: McpClientsView): McpClients => ({
  clients: view.clients.map((entry) => ({
    client: entry.client,
    conversation: entry.conversation,
    internalNotes: entry.internalNotes,
    escalationDialogue: entry.escalationDialogue,
    ticketData: entry.ticketData,
    attachments: entry.attachments,
    reply: entry.reply,
    editTicket: entry.editTicket,
    internalNote: entry.internalNote,
    escalate: entry.escalate,
    linearIssue: entry.linearIssue,
  })),
  updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString(),
  catalog: view.catalog.map((standing) => ({
    client: standing.client,
    enabled: standing.enabled,
    available: standing.available,
    unavailableReason: standing.unavailableReason,
    ...(standing.preRegisteredClientId === undefined ? {} : { preRegisteredClientId: standing.preRegisteredClientId }),
  })),
});
