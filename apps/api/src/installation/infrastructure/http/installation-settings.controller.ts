import { Body, Controller, Get, Header, HttpCode, Inject, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  attachmentRetentionPreviewQuerySchema, attachmentRetentionPreviewSchema, attachmentRetentionSchema, configureAttachmentRetentionRequestSchema, configureGmailClientRequestSchema, configureIntegrationContentRequestSchema, configureSlackDirectMessagesRequestSchema, enableJustInTimeRequestSchema, firstStepsSchema, gmailClientConfiguredSchema, gmailClientSchema, installationStatusSchema, integrationContentSchema, justInTimeEnabledSchema, slackDirectMessagesSettingSchema,
} from '@tasuke/contracts';
import type { AttachmentRetention, AttachmentRetentionPreview, AttachmentRetentionPreviewQuery, ConfigureAttachmentRetentionRequest, ConfigureGmailClientRequest, ConfigureIntegrationContentRequest, ConfigureSlackDirectMessagesRequest, EnableJustInTimeRequest, FirstSteps, GmailClient, GmailClientConfigured, InstallationStatus, IntegrationContent, JustInTimeEnabled, SlackDirectMessagesSetting } from '@tasuke/contracts';
import { ConfigureIntegrationContent, GetIntegrationContent } from '../../application/integration-content.js';
import type { IntegrationContentView } from '../../application/integration-content.js';
import { ChangeSlackDirectMessages, GetSlackDirectMessages } from '../../application/slack-direct-messages-setting.js';
import type { SlackDirectMessagesView } from '../../application/slack-direct-messages-setting.js';
import { ConfigureAttachmentRetention, GetAttachmentRetention, PreviewAttachmentRetention } from '../../application/attachment-retention.js';
import type { AttachmentRetentionView } from '../../application/attachment-retention.js';
import { ConfigureGmailClient, GetGmailClient } from '../../application/gmail-client.js';
import { EnableJustInTimeForOwnDomain } from '../../../identity/application/enable-just-in-time-for-own-domain.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { DismissFirstSteps, GetFirstSteps } from '../../application/first-steps.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { GetInstallationStatus } from '../../application/get-installation-status.js';
import type { InstallationAddresses } from '../installation-addresses.js';
import { INSTALLATION_ADDRESSES } from '../../installation.tokens.js';
import { SingleModeGuard } from './single-mode.guard.js';

/**
 * ADR-0052 §5, the «Instalación» page of a self-hosted installation: the organization administrator's (TENANT_ADMIN, decided by the use case: golden rule 9). Single mode
 * only: hosted mode answers 404 to everyone. Never cached by a client: it changes with the installation.
 */
@Controller({ path: 'installation', version: '1' })
@UseGuards(SingleModeGuard, AgentAuthGuard)
export class InstallationSettingsController {
  constructor(
    private readonly getStatus: GetInstallationStatus,
    private readonly getFirstSteps: GetFirstSteps,
    private readonly dismissFirstSteps: DismissFirstSteps,
    private readonly enableJustInTime: EnableJustInTimeForOwnDomain,
    @Inject(INSTALLATION_ADDRESSES) private readonly addresses: () => InstallationAddresses,
    private readonly getGmailClient: GetGmailClient,
    private readonly configureGmailClient: ConfigureGmailClient,
    private readonly getContentSetting: GetIntegrationContent,
    private readonly configureContentSetting: ConfigureIntegrationContent,
    private readonly getDirectMessages: GetSlackDirectMessages,
    private readonly changeDirectMessages: ChangeSlackDirectMessages,
    private readonly getRetention: GetAttachmentRetention,
    private readonly previewRetention: PreviewAttachmentRetention,
    private readonly configureRetention: ConfigureAttachmentRetention,
  ) {}

  /** The checks of `doctor` run in the API (cached for 30 s), with the return addresses to copy into the OAuth clients. Never a secret. */
  @Get('status')
  @Header('Cache-Control', 'no-store')
  @ApiOk(installationStatusSchema, { description: 'The install diagnosis (the checks of doctor) and the addresses to authorize in the OAuth clients' })
  @ApiProblems(401, 403, 404, 500)
  @ApiRateLimited()
  async status(@CurrentActor() actor: AgentActorRef): Promise<InstallationStatus> {
    const result = await this.getStatus.execute({ actor });
    const refusal = result.isErr() ? result.unwrapErr() : undefined;
    if (refusal instanceof RateLimitedError) throw new DomainProblemException(refusal, { 'Retry-After': String(refusal.retryAfterSeconds) });
    const view = orProblem(result);
    return {
      checkedAt: view.checkedAt.toISOString(),
      summary: view.summary,
      findings: view.findings.map(({ cause, fix, ...item }) => ({ ...item, ...(cause === undefined ? {} : { cause }), ...(fix === undefined ? {} : { fix }), facts: { ...item.facts } as InstallationStatus['findings'][number]['facts'] })),
      ...this.addresses(),
    };
  }

  /** SP-13d: the «Primeros pasos», each done or pending from the organization's real state, and what the one-click JIT step can do. */
  @Get('first-steps')
  @Header('Cache-Control', 'no-store')
  @ApiOk(firstStepsSchema, { description: 'The first steps of the installation, done or pending, and whether they were dismissed' })
  @ApiProblems(401, 403, 404, 500)
  async firstSteps(@CurrentActor() actor: AgentActorRef): Promise<FirstSteps> {
    const view = orProblem(await this.getFirstSteps.execute({ actor }));
    return { dismissed: view.dismissed, steps: [...view.steps], justInTime: { ...view.justInTime, providers: [...view.justInTime.providers] } };
  }

  /** SP-13d: puts the first steps away for the organization. Idempotent. */
  @Post('first-steps/dismissal')
  @HttpCode(204)
  @ApiNoContent({ description: 'The first steps are dismissed for the organization' })
  @ApiProblems(401, 403, 404, 500)
  async dismiss(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.dismissFirstSteps.execute({ actor }));
  }

  /**
   * SP-13d: turns on just-in-time sign-in in a provider of the organization for the administrator's own e-mail domain, keeping the rest of the provider as it is (the
   * provider's usual edit: 422 `INVALID_IDENTITY_PROVIDER_DATA` on `jit` for a public domain, personal Google accounts, a Workspace provider of other domains or a bridge;
   * 409 `IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT` for a provider of the environment; 409 `OWN_EMAIL_DOMAIN_UNKNOWN` when the account keeps no e-mail). Idempotent.
   */
  @Post('first-steps/just-in-time')
  @HttpCode(200)
  @ApiOk(justInTimeEnabledSchema, { description: 'Just-in-time sign-in is on for this domain in that provider' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async justInTime(@Body({ schema: enableJustInTimeRequestSchema }) body: EnableJustInTimeRequest, @CurrentActor() actor: AgentActorRef): Promise<JustInTimeEnabled> {
    return orProblem(await this.enableJustInTime.execute({ actor, providerId: body.providerId }));
  }

  /** ADR-0052 §5: the Gmail OAuth client: where it comes from (the environment wins), its id (never its secret), the redirect URI to authorize and the connected mailboxes. */
  @Get('gmail-client')
  @Header('Cache-Control', 'no-store')
  @ApiOk(gmailClientSchema, { description: 'The Gmail OAuth client of the installation, never its secret' })
  @ApiProblems(401, 403, 404, 500)
  async gmailClient(@CurrentActor() actor: AgentActorRef): Promise<GmailClient> {
    return orProblem(await this.getGmailClient.execute({ actor }));
  }

  /**
   * ADR-0052 §5: saves the Gmail OAuth client from the panel, its secret sealed in the directory, in use at once. A client with another id first disconnects every connected
   * mailbox (each one is reconnected by consent). 409 `GMAIL_CLIENT_MANAGED_BY_ENVIRONMENT` while `GMAIL_OAUTH_*` are set, `GMAIL_REDIRECT_URI_UNKNOWN` without `PUBLIC_URL`,
   * `SECRET_SEALING_NOT_CONFIGURED` without a master key; 422 `INVALID_GMAIL_CLIENT_DATA`.
   */
  @Put('gmail-client')
  @Header('Cache-Control', 'no-store')
  @ApiOk(gmailClientConfiguredSchema, { description: 'The client is saved and in use; how many mailboxes it disconnected' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async configureGmail(@Body({ schema: configureGmailClientRequestSchema }) body: ConfigureGmailClientRequest, @CurrentActor() actor: AgentActorRef): Promise<GmailClientConfigured> {
    return orProblem(await this.configureGmailClient.execute({ actor, clientId: body.clientId, clientSecret: body.clientSecret }));
  }

  /** ADR-0070: whether the organization shows the content of messages in integrations (internal Slack threads). The organization administrator and any PRODUCT_ADMIN read it. */
  @Get('integration-content')
  @Header('Cache-Control', 'no-store')
  @ApiOk(integrationContentSchema, { description: 'The message content in integrations of the organization: off while it was never set' })
  @ApiProblems(401, 403, 404, 500)
  async integrationContent(@CurrentActor() actor: AgentActorRef): Promise<IntegrationContent> {
    return integrationContentOf(orProblem(await this.getContentSetting.execute({ actor })));
  }

  /**
   * ADR-0070 §4, §5: turns the message content in integrations on or off for the whole organization (TENANT_ADMIN only, audited). Nothing already posted is
   * edited: each later post follows the new value. Idempotent.
   */
  @Put('integration-content')
  @Header('Cache-Control', 'no-store')
  @ApiOk(integrationContentSchema, { description: 'The setting as it is now' })
  @ApiProblems(401, 403, 404, 422, 500)
  async configureIntegrationContent(@Body({ schema: configureIntegrationContentRequestSchema }) body: ConfigureIntegrationContentRequest, @CurrentActor() actor: AgentActorRef): Promise<IntegrationContent> {
    return integrationContentOf(orProblem(await this.configureContentSetting.execute({ actor, enabled: body.contentInIntegrations })));
  }

  /** ADR-0140 §5: whether the organization turned on the direct messages of Slack («Mensajes directos»). The organization administrator and any PRODUCT_ADMIN read it. */
  @Get('slack-direct-messages')
  @Header('Cache-Control', 'no-store')
  @ApiOk(slackDirectMessagesSettingSchema, { description: 'The direct messages of Slack of the organization: off while it was never set' })
  @ApiProblems(401, 403, 404, 500)
  async slackDirectMessages(@CurrentActor() actor: AgentActorRef): Promise<SlackDirectMessagesSetting> {
    return slackDirectMessagesOf(orProblem(await this.getDirectMessages.execute({ actor })));
  }

  /**
   * ADR-0140 §5: turns the direct messages of Slack on or off for the whole organization (TENANT_ADMIN only, audited), after the manifest of the Slack app was updated.
   * Nothing already sent is edited: each notice follows the value when it is created. Idempotent.
   */
  @Put('slack-direct-messages')
  @Header('Cache-Control', 'no-store')
  @ApiOk(slackDirectMessagesSettingSchema, { description: 'The setting as it is now' })
  @ApiProblems(401, 403, 404, 422, 500)
  async configureSlackDirectMessages(@Body({ schema: configureSlackDirectMessagesRequestSchema }) body: ConfigureSlackDirectMessagesRequest, @CurrentActor() actor: AgentActorRef): Promise<SlackDirectMessagesSetting> {
    return slackDirectMessagesOf(orProblem(await this.changeDirectMessages.execute({ actor, enabled: body.enabled })));
  }

  /** ADR-0072 §5, §6: «Conservar los adjuntos» of the organization; the defaults (90 days from the resolved ticket), not configured, while never saved. The organization administrator and any PRODUCT_ADMIN read it. */
  @Get('attachment-retention')
  @Header('Cache-Control', 'no-store')
  @ApiOk(attachmentRetentionSchema, { description: 'The attachment retention of the organization: the defaults, not configured, while it was never saved' })
  @ApiProblems(401, 403, 404, 500)
  async attachmentRetention(@CurrentActor() actor: AgentActorRef): Promise<AttachmentRetention> {
    return attachmentRetentionOf(orProblem(await this.getRetention.execute({ actor })));
  }

  /** ADR-0072 §10: how many linked files, and how many bytes, the next run would delete with these values, counted now. Deletes nothing. */
  @Get('attachment-retention/preview')
  @Header('Cache-Control', 'no-store')
  @ApiOk(attachmentRetentionPreviewSchema, { description: 'What the next run would delete with these values' })
  @ApiProblems(401, 403, 404, 422, 500)
  async attachmentRetentionPreview(@Query({ schema: attachmentRetentionPreviewQuerySchema }) query: AttachmentRetentionPreviewQuery, @CurrentActor() actor: AgentActorRef): Promise<AttachmentRetentionPreview> {
    return orProblem(await this.previewRetention.execute({ actor, days: query.days, startsFrom: query.startsFrom }));
  }

  /**
   * ADR-0072 §5, §9, §10: saves the organization's attachment retention (TENANT_ADMIN only, audited with the count the administrator confirmed). From the first
   * save the expiry deletes; saving the values already saved records nothing. 422 `INVALID_ATTACHMENT_RETENTION_DATA` out of range.
   */
  @Put('attachment-retention')
  @Header('Cache-Control', 'no-store')
  @ApiOk(attachmentRetentionSchema, { description: 'The retention as it is now' })
  @ApiProblems(401, 403, 404, 422, 500)
  async configureAttachmentRetention(@Body({ schema: configureAttachmentRetentionRequestSchema }) body: ConfigureAttachmentRetentionRequest, @CurrentActor() actor: AgentActorRef): Promise<AttachmentRetention> {
    return attachmentRetentionOf(orProblem(await this.configureRetention.execute({ actor, days: body.days, startsFrom: body.startsFrom, confirmedCount: body.confirmedCount })));
  }
}

const integrationContentOf = (view: IntegrationContentView): IntegrationContent => ({ contentInIntegrations: view.enabled, updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString() });

const slackDirectMessagesOf = (view: SlackDirectMessagesView): SlackDirectMessagesSetting => ({ enabled: view.enabled, updatedAt: view.updatedAt === null ? null : view.updatedAt.toISOString() });

const attachmentRetentionOf = (view: AttachmentRetentionView): AttachmentRetention => ({
  days: view.days,
  startsFrom: view.startsFrom,
  configured: view.configured,
  configuredAt: view.configuredAt === null ? null : view.configuredAt.toISOString(),
});
