import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { parsePublicUrlEnv } from '../config/public-url.config.js';
import { gmailConfig } from '../email/infrastructure/gmail.config.js';
import { EmailModule } from '../email/email.module.js';
import { SUPPORT_MAILBOX_REPOSITORY } from '../email/email.tokens.js';
import type { SupportMailboxRepository } from '../email/domain/support-mailbox.repository.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ListAgents } from '../identity/application/list-agents.js';
import { ListIdentityProviders } from '../identity/application/list-identity-providers.js';
import type { TeamMembershipReader } from '../identity/application/ports/team-membership.reader.js';
import type { AgentRepository } from '../identity/domain/agent.repository.js';
import { AGENT_REPOSITORY } from '../identity/identity.tokens.js';
import { ListProducts } from '../products/application/list-products.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_WIDGET_APPEARANCES, SIGNATURE_FILE_EXPIRY_PREVIEW, TEAM_MEMBERSHIP_DIRECTORY } from '../products/products.tokens.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import { DismissFirstSteps, GetFirstSteps } from './application/first-steps.js';
import type { FirstStepsDismissal, FirstStepsFacts } from './application/ports/first-steps.js';
import { OrganizationFirstStepsFacts } from './infrastructure/organization-first-steps-facts.js';
import { InstallationSettingSchema, MongoFirstStepsDismissal } from './infrastructure/persistence/mongo-first-steps-dismissal.js';
import type { InstallationSettingDoc } from './infrastructure/persistence/mongo-first-steps-dismissal.js';
import { SharedModule } from '../shared/shared.module.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { tenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { Clock } from '../shared/kernel/clock.js';
import { CLOCK } from '../shared/shared.tokens.js';
import { CachedInstallationDiagnosis, GetInstallationStatus } from './application/get-installation-status.js';
import type { InstallationDiagnosis } from './application/ports/installation-diagnosis.js';
import { DoctorInstallationDiagnosis } from './infrastructure/doctor-installation-diagnosis.js';
import { InstallationSettingsController } from './infrastructure/http/installation-settings.controller.js';
import { SingleModeGuard } from './infrastructure/http/single-mode.guard.js';
import { IntegrationSettingsModule } from './integration-settings.module.js';
import { McpClientsController } from './infrastructure/http/mcp-clients.controller.js';
import { McpActionsDelegationController } from './infrastructure/http/mcp-actions-delegation.controller.js';
import { McpActionLimitController } from './infrastructure/http/mcp-action-limit.controller.js';
import { McpReplyLimitController } from './infrastructure/http/mcp-reply-limit.controller.js';
import { McpContentDelegationController } from './infrastructure/http/mcp-content-delegation.controller.js';
import { PersonalAccessTokensSettingController } from './infrastructure/http/personal-access-tokens-setting.controller.js';
import { RetentionSettingsModule } from './retention-settings.module.js';
import { WidgetAppearanceSettingsModule } from './widget-appearance-settings.module.js';
import { ConfigureOrganizationBrand, GetOrganizationBrand } from './application/organization-brand.js';
import { ConfigureOrganizationPublicPages, GetOrganizationPublicPages } from './application/organization-public-pages.js';
import { ConfigureOrganizationWidgetAppearance, GetOrganizationWidgetAppearance } from './application/organization-widget-appearance.js';
import type { ProductWidgetAppearances } from './application/ports/product-widget-appearances.js';
import type { WidgetAppearanceSettings } from './application/ports/widget-appearance-settings.js';
import { OrganizationBrandController } from './infrastructure/http/organization-brand.controller.js';
import { OrganizationPublicPagesController } from './infrastructure/http/organization-public-pages.controller.js';
import { OrganizationWidgetAppearanceController } from './infrastructure/http/organization-widget-appearance.controller.js';
import { WIDGET_APPEARANCE_SETTINGS } from './installation.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { PreviewAttachmentRetention } from './application/attachment-retention.js';
import type { AttachmentExpiryPreview } from './application/ports/attachment-expiry-preview.js';
import type { SignatureFileExpiryPreview } from './application/ports/signature-file-expiry-preview.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { ATTACHMENT_EXPIRY_PREVIEW } from '../ticketing/ticketing.tokens.js';
import { installationAddressesOf } from './infrastructure/installation-addresses.js';
import type { InstallationAddresses } from './infrastructure/installation-addresses.js';
import { OrganizationConnectedMailboxes } from './infrastructure/organization-connected-mailboxes.js';
import { ConfigureGmailClient, GetGmailClient } from './application/gmail-client.js';
import type { ConnectedMailboxes } from './application/ports/gmail-client.js';
import { DisconnectMailbox } from '../email/application/mailbox-connection.js';
import { INSTALLATION_GMAIL_CLIENT } from '../email/infrastructure/gmail/installation-gmail-client.js';
import type { InstallationGmailClient } from '../email/infrastructure/gmail/installation-gmail-client.js';
import { CONNECTED_MAILBOXES, FIRST_STEPS_DISMISSAL, FIRST_STEPS_FACTS, INSTALLATION_ADDRESSES, INSTALLATION_DIAGNOSIS, INSTALLATION_RATE_LIMITER } from './installation.tokens.js';

/** Reads of the «Instalación» page per administrator and minute: a reload or two per check, far beyond what a person does; the diagnosis itself is cached. */
const STATUS_READS_PER_MINUTE = 20;

/**
 * The settings of a self-hosted installation (ADR-0052 §5): its «Instalación» page. Single mode only (`SingleModeGuard`); the organization's administrator only (the use
 * cases). The diagnosis is the one of `doctor`, run in this process on the API's own environment. The organization's widget appearance (ADR-0107 §22) is the exception:
 * its controller answers in both install modes, and its save checks every product of the organization.
 */
@Module({
  imports: [SharedModule, MongoModule, EventingModule, IdentityModule, ProductsModule, EmailModule, IntegrationSettingsModule, RetentionSettingsModule, WidgetAppearanceSettingsModule, TicketingModule, ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(gmailConfig)],
  controllers: [InstallationSettingsController, McpClientsController, McpContentDelegationController, McpActionsDelegationController, McpReplyLimitController, McpActionLimitController, PersonalAccessTokensSettingController, OrganizationWidgetAppearanceController, OrganizationBrandController, OrganizationPublicPagesController],
  providers: [
    SingleModeGuard,
    { provide: INSTALLATION_DIAGNOSIS, useFactory: (client: InstallationGmailClient): InstallationDiagnosis => new DoctorInstallationDiagnosis(process.env, () => client.current()), inject: [INSTALLATION_GMAIL_CLIENT] },
    { provide: INSTALLATION_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, { limit: STATUS_READS_PER_MINUTE, windowSeconds: 60, maxKeys: 1000 }), inject: [CLOCK] },
    {
      provide: INSTALLATION_ADDRESSES,
      // Read on every request: the Gmail client may be saved from the panel meanwhile (ADR-0052 §5).
      useFactory: (client: InstallationGmailClient) => {
        const publicUrl = parsePublicUrlEnv(process.env);
        return (): InstallationAddresses => installationAddressesOf(publicUrl, client.current());
      },
      inject: [INSTALLATION_GMAIL_CLIENT],
    },
    {
      provide: GetInstallationStatus,
      useFactory: (diagnosis: InstallationDiagnosis, clock: Clock, limiter: RateLimiter) => new GetInstallationStatus(new CachedInstallationDiagnosis(diagnosis, clock), limiter),
      inject: [INSTALLATION_DIAGNOSIS, CLOCK, INSTALLATION_RATE_LIMITER],
    },
    // SP-13d: the first steps, each read through the context that owns it.
    {
      provide: FIRST_STEPS_FACTS,
      useFactory: (listProducts: ListProducts, listAgents: ListAgents, listProviders: ListIdentityProviders, mailboxes: SupportMailboxRepository, teams: TeamMembershipReader, agents: AgentRepository): FirstStepsFacts =>
        new OrganizationFirstStepsFacts({ listProducts, listAgents, listProviders, mailboxes, teams, agents }),
      inject: [ListProducts, ListAgents, ListIdentityProviders, SUPPORT_MAILBOX_REPOSITORY, TEAM_MEMBERSHIP_DIRECTORY, AGENT_REPOSITORY],
    },
    {
      provide: FIRST_STEPS_DISMISSAL,
      useFactory: (models: TenantModels, tenants: TenantContext): FirstStepsDismissal =>
        new MongoFirstStepsDismissal(new TenantScopedCollection(models.model<InstallationSettingDoc>('InstallationSetting', InstallationSettingSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: GetFirstSteps, useFactory: (facts: FirstStepsFacts, dismissal: FirstStepsDismissal) => new GetFirstSteps(facts, dismissal), inject: [FIRST_STEPS_FACTS, FIRST_STEPS_DISMISSAL] },
    // ADR-0052 §5: the Gmail OAuth client from the panel, kept by the email context; the connected mailboxes cut through it when the client id changes.
    {
      provide: CONNECTED_MAILBOXES,
      useFactory: (mailboxes: SupportMailboxRepository, disconnect: DisconnectMailbox): ConnectedMailboxes => new OrganizationConnectedMailboxes(mailboxes, disconnect),
      inject: [SUPPORT_MAILBOX_REPOSITORY, DisconnectMailbox],
    },
    { provide: GetGmailClient, useFactory: (client: InstallationGmailClient, mailboxes: ConnectedMailboxes) => new GetGmailClient(client, mailboxes), inject: [INSTALLATION_GMAIL_CLIENT, CONNECTED_MAILBOXES] },
    {
      provide: ConfigureGmailClient,
      useFactory: (client: InstallationGmailClient, mailboxes: ConnectedMailboxes, clock: Clock) => new ConfigureGmailClient(client, mailboxes, clock),
      inject: [INSTALLATION_GMAIL_CLIENT, CONNECTED_MAILBOXES, CLOCK],
    },
    // ADR-0072 §10: the preview of the retention, counted by ticketing and by products (the signatures' dropped files) with the counts their purges use.
    {
      provide: PreviewAttachmentRetention,
      useFactory: (preview: AttachmentExpiryPreview, signatureFiles: SignatureFileExpiryPreview, clock: Clock) => new PreviewAttachmentRetention(preview, signatureFiles, clock),
      inject: [ATTACHMENT_EXPIRY_PREVIEW, SIGNATURE_FILE_EXPIRY_PREVIEW, CLOCK],
    },
    // ADR-0107 §22, ADR-0119: the organization's widget appearance, with the contrast warnings of every product and group (products offers their own options).
    {
      provide: GetOrganizationWidgetAppearance,
      useFactory: (settings: WidgetAppearanceSettings, products: ProductWidgetAppearances) => new GetOrganizationWidgetAppearance(settings, products),
      inject: [WIDGET_APPEARANCE_SETTINGS, PRODUCT_WIDGET_APPEARANCES],
    },
    {
      provide: ConfigureOrganizationWidgetAppearance,
      useFactory: (settings: WidgetAppearanceSettings, products: ProductWidgetAppearances, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ConfigureOrganizationWidgetAppearance(settings, products, events, uow, contexts),
      inject: [WIDGET_APPEARANCE_SETTINGS, PRODUCT_WIDGET_APPEARANCES, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0163 §5: the organization's options of the public pages.
    { provide: GetOrganizationPublicPages, useFactory: (settings: WidgetAppearanceSettings) => new GetOrganizationPublicPages(settings), inject: [WIDGET_APPEARANCE_SETTINGS] },
    {
      provide: ConfigureOrganizationPublicPages,
      useFactory: (settings: WidgetAppearanceSettings, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) => new ConfigureOrganizationPublicPages(settings, events, uow, contexts),
      inject: [WIDGET_APPEARANCE_SETTINGS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    // ADR-0163 §1: the organization's brand.
    {
      provide: GetOrganizationBrand,
      useFactory: (settings: WidgetAppearanceSettings, products: ProductWidgetAppearances) => new GetOrganizationBrand(settings, products),
      inject: [WIDGET_APPEARANCE_SETTINGS, PRODUCT_WIDGET_APPEARANCES],
    },
    {
      provide: ConfigureOrganizationBrand,
      useFactory: (settings: WidgetAppearanceSettings, products: ProductWidgetAppearances, events: EventRecorder, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ConfigureOrganizationBrand(settings, products, events, uow, contexts),
      inject: [WIDGET_APPEARANCE_SETTINGS, PRODUCT_WIDGET_APPEARANCES, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: DismissFirstSteps, useFactory: (dismissal: FirstStepsDismissal, clock: Clock) => new DismissFirstSteps(dismissal, clock), inject: [FIRST_STEPS_DISMISSAL, CLOCK] },
  ],
})
export class InstallationModule {}
