import { Body, Controller, Delete, Get, Header, HttpCode, Put, UseGuards } from '@nestjs/common';
import { connectSlackAppRequestSchema, setSlackSigningSecretRequestSchema, slackAppConnectedSchema, slackAppSchema } from '@tasuke/contracts';
import type { ConnectSlackAppRequest, SetSlackSigningSecretRequest, SlackApp, SlackAppConnected } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { SingleModeGuard } from '../../../installation/infrastructure/http/single-mode.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ConnectSlackApp, DisconnectSlackApp, GetSlackApp, SetSlackSigningSecret } from '../../application/slack-app.js';

/**
 * ADR-0054 §3, part of the «Instalación» page of a self-hosted installation (ADR-0052 §5): the organization administrator's (TENANT_ADMIN, decided by the use
 * cases: golden rule 9). Single mode only: hosted mode answers 404 to everyone. Never cached by a client. The tokens are write-only: no answer carries one.
 */
@Controller({ path: 'installation/slack', version: '1' })
@UseGuards(SingleModeGuard, AgentAuthGuard)
export class SlackAppController {
  constructor(
    private readonly getSlackApp: GetSlackApp,
    private readonly connectSlackApp: ConnectSlackApp,
    private readonly disconnectSlackApp: DisconnectSlackApp,
    private readonly setSlackSigningSecret: SetSlackSigningSecret,
  ) {}

  /** Whether a Slack app is connected and to which workspace, and the manifest to create one from. Never a token. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(slackAppSchema, { description: 'The Slack app of the installation and the manifest to create it from; never a token' })
  @ApiProblems(401, 403, 404, 500)
  async get(@CurrentActor() actor: AgentActorRef): Promise<SlackApp> {
    const view = orProblem(await this.getSlackApp.execute({ actor }));
    return { ...view, connectedAt: view.connectedAt?.toISOString() ?? null };
  }

  /**
   * Saves the bot token and the app-level token: validated with Slack first (`auth.test`, a connection opening), then sealed and in use at once, replacing the
   * ones there were. 422 `INVALID_SLACK_TOKENS` (not a token of its kind) or `SLACK_TOKENS_REJECTED` (Slack refused it), 409 `SECRET_SEALING_NOT_CONFIGURED`
   * without a master key, 503 `SLACK_UNAVAILABLE`.
   */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOk(slackAppConnectedSchema, { description: 'The tokens are saved and in use; the workspace they belong to' })
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  async connect(@Body({ schema: connectSlackAppRequestSchema }) body: ConnectSlackAppRequest, @CurrentActor() actor: AgentActorRef): Promise<SlackAppConnected> {
    return orProblem(await this.connectSlackApp.execute({ actor, botToken: body.botToken, appToken: body.appToken }));
  }

  /**
   * ADR-0077 §5: saves the signing secret of the connected app, sealed and in use at once; it verifies Slackbot's requests to `/v1/mcp/slack`. Write-only:
   * no answer carries it. 422 `INVALID_SLACK_TOKENS` (field `signingSecret`), 409 `SLACK_NOT_CONNECTED` or `SECRET_SEALING_NOT_CONFIGURED`.
   */
  @Put('signing-secret')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContent({ description: 'The signing secret is saved and in use' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async signingSecret(@Body({ schema: setSlackSigningSecretRequestSchema }) body: SetSlackSigningSecretRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setSlackSigningSecret.execute({ actor, signingSecret: body.signingSecret }));
  }

  /** Removes the tokens: Slack is off for the installation (ADR-0037). Idempotent. */
  @Delete()
  @HttpCode(204)
  @ApiNoContent({ description: 'Slack is disconnected' })
  @ApiProblems(401, 403, 404, 500)
  async disconnect(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.disconnectSlackApp.execute({ actor }));
  }
}
