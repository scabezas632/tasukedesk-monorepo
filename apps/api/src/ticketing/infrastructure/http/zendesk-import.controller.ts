import { Body, Controller, Delete, Get, Header, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { connectZendeskRequestSchema, zendeskCatalogSchema, zendeskConnectionSchema, zendeskConnectionStatusSchema } from '@tasuke/contracts';
import type { ConnectZendeskRequest, ZendeskCatalog, ZendeskConnectionStatus, ZendeskConnectionView } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConnectZendesk, DisconnectZendesk, GetZendeskCatalog, GetZendeskConnection, TestZendeskConnection } from '../../application/zendesk-import-connection.js';
import type { ZendeskImportConnectionView } from '../../application/zendesk-import-connection.js';

const wire = (view: ZendeskImportConnectionView): ZendeskConnectionView => ({
  subdomain: view.subdomain,
  email: view.email,
  requestsPerMinute: view.requestsPerMinute,
  connectedAt: view.connectedAt.toISOString(),
  lastTest: view.lastTest === null ? null : { at: view.lastTest.at.toISOString(), outcome: view.lastTest.outcome },
});

/**
 * The Zendesk connection of the organization over HTTP (ADR-0079 §1-3): organization administration, so every route is an agent's and the use case decides
 * who may (only a TENANT_ADMIN, golden rule 9): the guard only authenticates. Available in single and hosted modes alike. The API token is write-only: no
 * answer carries it.
 */
@Controller({ path: 'imports/zendesk', version: '1' })
@UseGuards(AgentAuthGuard)
export class ZendeskImportController {
  constructor(
    private readonly getConnection: GetZendeskConnection,
    private readonly connectZendesk: ConnectZendesk,
    private readonly retestConnection: TestZendeskConnection,
    private readonly disconnectZendesk: DisconnectZendesk,
    private readonly getCatalog: GetZendeskCatalog,
  ) {}

  /** The connection of the organization (subdomain, address, request budget, when it was connected and how its last test went), or null. Never the token. */
  @Get('connection')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskConnectionStatusSchema)
  @ApiProblems(401, 403, 500)
  async status(@CurrentActor() actor: AgentActorRef): Promise<ZendeskConnectionStatus> {
    const view = orProblem(await this.getConnection.execute({ actor }));
    return { connection: view === null ? null : wire(view) };
  }

  /**
   * Connects the organization's Zendesk account, or connects it again with other credentials. They are tested first with a read-only call that must answer
   * for a Zendesk administrator: 422 `ZENDESK_CONNECTION_REFUSED` (`field`, `reason`) otherwise, 503 `ZENDESK_UNAVAILABLE` when Zendesk cannot be reached. The
   * token is kept sealed; 409 `SECRET_SEALING_NOT_CONFIGURED` when the installation has no master key. Answers the connection, never the token.
   */
  @Put('connection')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskConnectionSchema)
  @ApiProblems(401, 403, 409, 422, 500, 503)
  async connect(@Body({ schema: connectZendeskRequestSchema }) body: ConnectZendeskRequest, @CurrentActor() actor: AgentActorRef): Promise<ZendeskConnectionView> {
    const command = { actor, subdomain: body.subdomain, email: body.email, apiToken: body.apiToken, ...(body.requestsPerMinute === undefined ? {} : { requestsPerMinute: body.requestsPerMinute }) };
    return wire(orProblem(await this.connectZendesk.execute(command)));
  }

  /** Disconnects the organization's Zendesk account: the sealed token is deleted. Idempotent. */
  @Delete('connection')
  @ApiNoContent({ description: 'The organization has no Zendesk connection' })
  @ApiProblems(401, 403, 409, 500)
  async disconnect(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.disconnectZendesk.execute({ actor }));
  }

  /** Tests the stored credentials again and answers the connection with how it went (`lastTest`), whatever Zendesk answered. 409 `ZENDESK_NOT_CONNECTED` without one. */
  @Post('connection/test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskConnectionSchema)
  @ApiProblems(401, 403, 409, 500)
  async testConnection(@CurrentActor() actor: AgentActorRef): Promise<ZendeskConnectionView> {
    return wire(orProblem(await this.retestConnection.execute({ actor })));
  }

  /**
   * The brands, groups and custom statuses of the connected account, for the mapping editor (ids as the mapping file writes them). 409 `ZENDESK_NOT_CONNECTED`
   * without a connection, 422 `ZENDESK_CONNECTION_REFUSED` when Zendesk refuses the stored credentials, 503 `ZENDESK_UNAVAILABLE` when it cannot be reached.
   */
  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  @ApiOk(zendeskCatalogSchema)
  @ApiProblems(401, 403, 409, 422, 500, 503)
  async catalog(@CurrentActor() actor: AgentActorRef): Promise<ZendeskCatalog> {
    const catalog = orProblem(await this.getCatalog.execute({ actor }));
    return { brands: [...catalog.brands], groups: [...catalog.groups], customStatuses: [...catalog.customStatuses] };
  }
}
