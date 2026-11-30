import { Body, Controller, Delete, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { completeLinearConnectionRequestSchema, linearAuthorizationSchema, linearConnectionSchema, linearConnectionStateSchema } from '@tasuke/contracts';
import type { CompleteLinearConnectionRequest, LinearAuthorization, LinearConnection, LinearConnectionState } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CompleteLinearConnection, DisconnectLinear, GetLinearConnection, StartLinearConnection } from '../../application/linear-connection.js';
import type { LinearConnectionView } from '../../application/linear-connection.js';

const wire = (view: LinearConnectionView): LinearConnection => ({ workspace: { ...view.workspace }, status: view.status, connectedAt: view.connectedAt.toISOString(), connectedBy: view.connectedBy });

/**
 * The organization's Linear connection over HTTP (ADR-0124 §1): organization administration, so every route is an agent's and the use cases decide who may
 * (only a TENANT_ADMIN, golden rule 9): the guard only authenticates. The tokens never leave the API (golden rule 10): no answer carries one, and none is cached.
 */
@Controller({ path: 'integrations/linear', version: '1' })
@UseGuards(AgentAuthGuard)
export class LinearConnectionController {
  constructor(
    private readonly getConnection: GetLinearConnection,
    private readonly startConnection: StartLinearConnection,
    private readonly completeConnection: CompleteLinearConnection,
    private readonly disconnectLinear: DisconnectLinear,
  ) {}

  /** Whether the installation has a Linear OAuth app, and the organization's connection or null. Never a token. */
  @Get('connection')
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearConnectionStateSchema)
  @ApiProblems(401, 403, 500)
  async state(@CurrentActor() actor: AgentActorRef): Promise<LinearConnectionState> {
    const { configured, connection } = orProblem(await this.getConnection.execute({ actor }));
    return { configured, connection: connection === null ? null : wire(connection) };
  }

  /**
   * Starts connecting the workspace: where the panel sends the browser to consent at Linear (`actor=app`). Linear comes back to the panel's callback page, which
   * finishes with `POST /v1/integrations/linear/connection`. 409 `LINEAR_NOT_CONFIGURED` without an OAuth app, `SECRET_SEALING_NOT_CONFIGURED` without a master key.
   */
  @Post('connection-attempts')
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearAuthorizationSchema, { status: 201, description: 'The attempt waits ten minutes for the browser to come back' })
  @ApiProblems(401, 403, 409, 500)
  async start(@CurrentActor() actor: AgentActorRef): Promise<LinearAuthorization> {
    const started = orProblem(await this.startConnection.execute({ actor }));
    return { authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() };
  }

  /**
   * Finishes connecting with what Linear sent back to the panel, replacing any previous connection. 422 `LINEAR_CONNECTION_FAILED` for an unknown, expired or
   * another agent's attempt or a refused code; 503 `LINEAR_UNAVAILABLE` when Linear cannot be reached or rate-limits; 502 for an answer it does not expect.
   */
  @Post('connection')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(linearConnectionSchema)
  @ApiProblems(401, 403, 409, 422, 500, 502, 503)
  async complete(@Body({ schema: completeLinearConnectionRequestSchema }) body: CompleteLinearConnectionRequest, @CurrentActor() actor: AgentActorRef): Promise<LinearConnection> {
    return wire(orProblem(await this.completeConnection.execute({ actor, state: body.state, code: body.code })));
  }

  /** Disconnects the workspace: the connection is deleted and its tokens revoked at Linear (best effort). Idempotent. */
  @Delete('connection')
  @Header('Cache-Control', 'no-store')
  @ApiNoContent({ description: 'The organization has no Linear connection' })
  @ApiProblems(401, 403, 409, 500)
  async disconnect(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.disconnectLinear.execute({ actor }));
  }
}
