import { Inject, Injectable, Module } from '@nestjs/common';
import { externalCopyRegistration, ExternalCopiesModule } from '../privacy/external-copies.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import type { TicketMails } from '../ticketing/application/ports/ticket-mails.js';
import { TICKET_MAILS } from '../ticketing/ticketing.tokens.js';
import { GmailExternalCopies } from './infrastructure/gmail-external-copies.js';
import { supportMailboxProductEraser } from './infrastructure/persistence/support-mailbox-product-eraser.js';
import { NOOP_METRICS } from '../shared/application/metrics.js';
import type { Metrics } from '../shared/application/metrics.js';
import { METRICS } from '../shared/infrastructure/metrics/metrics.tokens.js';
import { MongoMailboxGauges, registerMailboxGauges } from './infrastructure/metrics/mongo-mailbox-gauges.js';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { emailEventSchemas } from '@tasuke/contracts';
import type { Connection, Model } from 'mongoose';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION, TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import type { DataLocation, TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { MailboxAddressDirectory } from './application/ports/mailbox-address.directory.js';
import { MAILBOX_CURSORS, GOOGLE_OAUTH_CLIENT, MAILBOX, MAILBOX_ADDRESS_DIRECTORY, MAILBOX_AUTHORIZER, MAILBOX_CONNECTION_ATTEMPTS, MAILBOX_CONNECTION_DEPS, MAILBOX_GAUGES, SUPPORT_MAILBOX_MODEL, SUPPORT_MAILBOX_REPOSITORY } from './email.tokens.js';
import { GmailMailbox } from './infrastructure/gmail/gmail-mailbox.js';
import { GoogleOAuthClient } from './infrastructure/gmail/google-oauth.client.js';
import { gmailConfig } from './infrastructure/gmail.config.js';
import { INSTALLATION_GMAIL_CLIENT, InstallationGmailClient } from './infrastructure/gmail/installation-gmail-client.js';
import { installationGmailClientModelOf, MongoInstallationGmailClientStore } from './infrastructure/persistence/installation-gmail-client.store.js';
import { PanelOrigins } from '../shared/infrastructure/tenancy/panel-origins.js';
import { tenancyConfig, TenancyMode } from '../shared/infrastructure/tenancy/tenancy.config.js';
import { mailboxAddressModelOf, MongoMailboxAddressDirectory } from './infrastructure/persistence/mongo-mailbox-address.directory.js';
import { InfrastructureIntakeFaults } from './infrastructure/intake-faults.js';
import { EmailIntakeFailureSchema, MongoIntakeFailureStore } from './infrastructure/persistence/mongo-intake-failure.store.js';
import type { EmailIntakeFailureDoc } from './infrastructure/persistence/mongo-intake-failure.store.js';
import { MongoSupportMailboxRepository } from './infrastructure/persistence/mongo-support-mailbox.repository.js';
import { MailboxConnectionAttemptSchema, MongoConnectionAttemptStore } from './infrastructure/persistence/mongo-connection-attempt.store.js';
import type { MailboxConnectionAttemptDoc } from './infrastructure/persistence/mongo-connection-attempt.store.js';
import { CryptoConnectionSecrets, GmailAuthorizer } from './infrastructure/gmail/gmail-authorizer.js';
import { MailboxesController } from './infrastructure/http/mailboxes.controller.js';
import { ListMailboxes } from './application/list-mailboxes.js';
import { RegisterMailbox } from './application/register-mailbox.js';
import { UpdateMailbox } from './application/update-mailbox.js';
import { CompleteMailboxConnection, DisconnectMailbox, StartMailboxConnection } from './application/mailbox-connection.js';
import type { MailboxConnectionDeps } from './application/mailbox-connection.js';
import type { Mailbox } from './application/ports/mailbox.js';
import type { MailboxAuthorizer, MailboxConnectionAttemptStore, MailboxProductDirectory } from './application/ports/mailbox-connection.js';
import type { SupportMailboxRepository } from './domain/support-mailbox.repository.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AgentAuthGuard } from '../identity/infrastructure/http/agent-auth.guard.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_EXISTENCE_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY } from '../products/products.tokens.js';
import type { ReplySettingsDirectory } from '../ticketing/application/ports/reply-settings.directory.js';
import type { CustomerReplyChannel } from '../ticketing/application/ports/customer-reply.channel.js';
import { CUSTOMER_REPLY_CHANNEL, MAILBOX_MODE_GATE, PRODUCT_MAILBOX_DIRECTORY, SUPPORT_ADDRESS_DIRECTORY, SYSTEM_NOTICE_CHANNEL } from '../ticketing/ticketing.tokens.js';
import type { SystemNoticeChannel } from '../ticketing/application/ports/system-notice.channel.js';
import type { SupportAddressDirectory } from '../ticketing/application/ports/system-notice.log.js';
import { SwitchableSupportAddressDirectory, SwitchableSystemNoticeChannel } from '../ticketing/infrastructure/notices/switchable-system-notices.js';
import { EmailSystemNoticeChannel } from './infrastructure/outbound/email-system-notice.channel.js';
import type { MailboxModeGate } from '../ticketing/application/ports/mailbox-mode.gate.js';
import { SwitchableMailboxModeGate } from '../ticketing/infrastructure/delivery/switchable-mailbox-mode-gate.js';
import { SupportMailboxModeGate } from './infrastructure/support-mailbox-mode.gate.js';
import type { ProductMailboxDirectory } from '../ticketing/application/ports/product-mailbox.directory.js';
import { SwitchableProductMailboxDirectory } from '../ticketing/infrastructure/delivery/switchable-product-mailbox-directory.js';
import { SupportProductMailboxDirectory } from './infrastructure/support-product-mailbox.directory.js';
import { SwitchableReplyChannel } from '../ticketing/infrastructure/delivery/switchable-reply-channel.js';
import { EmailReplyChannel } from './infrastructure/outbound/email-reply.channel.js';
import { MongoSentReplyLedger, SentReplySchema } from './infrastructure/persistence/mongo-sent-reply.ledger.js';
import type { SentReplyDoc } from './infrastructure/persistence/mongo-sent-reply.ledger.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { ReceiveEmail } from '../ticketing/application/receive-email.js';
import { RecordReplyDeliveryReport } from '../ticketing/application/record-reply-delivery-report.js';
import { PollMailbox } from './application/poll-mailbox.js';
import { ProcessInboundEmail } from './application/process-inbound-email.js';
import { StartMailboxPolling } from './application/start-mailbox-polling.js';
import type { MailboxCursorStore } from './application/ports/mailbox-cursor.store.js';
import { PostalMimeEmailParser } from './infrastructure/mime/postal-mime-email.parser.js';
import { MongoMailboxCursorStore, MailboxSyncSchema } from './infrastructure/persistence/mongo-mailbox-cursor.store.js';
import type { MailboxSyncDoc } from './infrastructure/persistence/mongo-mailbox-cursor.store.js';
import { PollMailboxTaskHandler } from './infrastructure/scheduling/poll-mailbox.task-handler.js';
import { ReceiveEmailIntake, RecordReplyDeliveryReportAdapter } from './infrastructure/ticketing-intake.js';
import { PostalMimeDeliveryReportParser } from './infrastructure/mime/postal-mime-delivery-report.parser.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { SupportMailboxSchema } from './infrastructure/persistence/support-mailbox.schema.js';
import type { SupportMailboxDoc } from './infrastructure/persistence/support-mailbox.schema.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';

/**
 * Registers the poller of the mailboxes in the scheduler before the runner starts (ADR-0006), and plugs the e-mail channel into ticketing's customer channel
 * (ADR-0048 §8) and system notice port (ADR-0050 §5): replies and automatic notices of e-mail tickets leave by the mailbox of their product from now on.
 */
@Injectable()
class EmailTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(PollMailbox) private readonly poll: PollMailbox,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CUSTOMER_REPLY_CHANNEL) private readonly customerChannel: CustomerReplyChannel,
    @Inject(EmailReplyChannel) private readonly emailChannel: EmailReplyChannel,
    @Inject(MAILBOX_MODE_GATE) private readonly modeGate: MailboxModeGate,
    @Inject(SUPPORT_MAILBOX_REPOSITORY) private readonly mailboxes: SupportMailboxRepository,
    @Inject(SYSTEM_NOTICE_CHANNEL) private readonly noticeChannel: SystemNoticeChannel,
    @Inject(EmailSystemNoticeChannel) private readonly emailNotices: EmailSystemNoticeChannel,
    @Inject(SUPPORT_ADDRESS_DIRECTORY) private readonly supportAddresses: SupportAddressDirectory,
    @Inject(MAILBOX_ADDRESS_DIRECTORY) private readonly mailboxAddresses: MailboxAddressDirectory,
    @Inject(PRODUCT_MAILBOX_DIRECTORY) private readonly productMailboxes: ProductMailboxDirectory,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new PollMailboxTaskHandler(this.poll, this.clock, new NestAppLogger(PollMailboxTaskHandler.name)));
    if (this.customerChannel instanceof SwitchableReplyChannel) this.customerChannel.use(this.emailChannel);
    if (this.modeGate instanceof SwitchableMailboxModeGate) this.modeGate.use(new SupportMailboxModeGate(this.mailboxes)); // READ_ONLY mailboxes send nothing
    // ADR-0050 §5, ADR-0035 §4: the automatic notices leave by the same mailboxes, and never answer one of them.
    if (this.noticeChannel instanceof SwitchableSystemNoticeChannel) this.noticeChannel.use(this.emailNotices);
    if (this.supportAddresses instanceof SwitchableSupportAddressDirectory) this.supportAddresses.use(this.mailboxAddresses);
    // ADR-0095 §2: an e-mail ticket moves only to a product whose own mailbox is connected.
    if (this.productMailboxes instanceof SwitchableProductMailboxDirectory) this.productMailboxes.use(new SupportProductMailboxDirectory(this.mailboxes));
  }
}

/** Registers the payload contract of every e-mail event before the dispatcher starts (ADR-0021). */
@Injectable()
class EmailEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(emailEventSchemas)) this.schemas.register(type, schema);
  }
}

/**
 * The e-mail channel (ADR-0048): the support mailboxes of the organization, their addresses in the global directory, and the Gmail adapter of the `Mailbox`
 * port. The installation's OAuth client and Google's endpoints come from `GMAIL_*` (`gmail.config.ts`).
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, SecretSealingModule, SchedulingModule, IdentityModule, ProductsModule, ProductErasureModule, ExternalCopiesModule, TicketingModule, TenancyModule, ConfigModule.forFeature(gmailConfig), ConfigModule.forFeature(tenancyConfig)],
  controllers: [MailboxesController],
  providers: [
    // ADR-0115 §3: a deleted product takes its support mailboxes with it.
    productEraserRegistration('email', (tenants: TenantContext, mailboxes: Model<object>) => supportMailboxProductEraser(new TenantScopedCollection(mailboxes, tenants)), [TENANT_CONTEXT, SUPPORT_MAILBOX_MODEL]),
    // ADR-0191 §7: the mail of an erased ticket goes to the trash of the support mailbox.
    externalCopyRegistration(
      'gmail',
      (models: TenantModels, tenants: TenantContext, tickets: TicketMails, mailboxes: SupportMailboxRepository, mailbox: Mailbox, clock: Clock) =>
        new GmailExternalCopies({ tickets, mailboxes, mailbox, clock, tenantId: () => tenants.current(), sends: new MongoSentReplyLedger(new TenantScopedCollection(models.model<SentReplyDoc>('SentReply', SentReplySchema), tenants)) }),
      [TENANT_MODELS, TENANT_CONTEXT, TICKET_MAILS, SUPPORT_MAILBOX_REPOSITORY, MAILBOX, CLOCK],
    ),
    AgentAuthGuard,
    EmailEventRegistration,
    { provide: SUPPORT_MAILBOX_MODEL, useFactory: (models: TenantModels) => models.model<SupportMailboxDoc>('SupportMailbox', SupportMailboxSchema), inject: [TENANT_MODELS] },
    {
      provide: MAILBOX_ADDRESS_DIRECTORY,
      useFactory: (directory: Connection, tenants: TenantContext) => new MongoMailboxAddressDirectory(mailboxAddressModelOf(directory), tenants),
      inject: [DIRECTORY_CONNECTION, TENANT_CONTEXT],
    },
    {
      provide: SUPPORT_MAILBOX_REPOSITORY,
      useFactory: (model: Model<SupportMailboxDoc>, writer: AggregateWriter, tenants: TenantContext, directory: MailboxAddressDirectory) =>
        new MongoSupportMailboxRepository(new TenantScopedCollection(model, tenants), writer, directory),
      inject: [SUPPORT_MAILBOX_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, MAILBOX_ADDRESS_DIRECTORY],
    },
    // ADR-0052 §5: the client is read when it is used: GMAIL_OAUTH_* win, else (single mode) the one saved from the panel, sealed in the directory.
    {
      provide: INSTALLATION_GMAIL_CLIENT,
      useFactory: (config: ConfigType<typeof gmailConfig>, tenancy: ConfigType<typeof tenancyConfig>, directory: Connection, sealer: SecretSealer) =>
        new InstallationGmailClient({ env: config.oauth, redirectUri: config.redirectUri, store: new MongoInstallationGmailClientStore(installationGmailClientModelOf(directory)), sealer, enabled: tenancy.mode === TenancyMode.SINGLE }),
      inject: [gmailConfig.KEY, tenancyConfig.KEY, DIRECTORY_CONNECTION, SECRET_SEALER],
    },
    {
      provide: GOOGLE_OAUTH_CLIENT,
      useFactory: (config: ConfigType<typeof gmailConfig>, client: InstallationGmailClient) =>
        new GoogleOAuthClient({
          credentials: () => {
            const current = client.current();
            return { clientId: current?.clientId ?? '', clientSecret: current?.clientSecret ?? '' };
          },
          authorizationUrl: config.endpoints.authorizationUrl,
          tokenUrl: config.endpoints.tokenUrl,
          revokeUrl: config.endpoints.revokeUrl,
        }),
      inject: [gmailConfig.KEY, INSTALLATION_GMAIL_CLIENT],
    },
    {
      provide: MAILBOX,
      useFactory: (oauth: GoogleOAuthClient, sealer: SecretSealer, config: ConfigType<typeof gmailConfig>, clock: Clock) => new GmailMailbox({ oauth, sealer, gmailApiUrl: config.endpoints.gmailApiUrl, clock }),
      inject: [GOOGLE_OAUTH_CLIENT, SECRET_SEALER, gmailConfig.KEY, CLOCK],
    },
    {
      provide: MAILBOX_AUTHORIZER,
      useFactory: (oauth: GoogleOAuthClient, client: InstallationGmailClient) => new GmailAuthorizer(oauth, () => client.current()),
      inject: [GOOGLE_OAUTH_CLIENT, INSTALLATION_GMAIL_CLIENT],
    },
    {
      provide: MAILBOX_CONNECTION_ATTEMPTS,
      useFactory: (models: TenantModels, tenants: TenantContext) => new MongoConnectionAttemptStore(new TenantScopedCollection(models.model<MailboxConnectionAttemptDoc>('MailboxConnectionAttempt', MailboxConnectionAttemptSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: MAILBOX_CONNECTION_DEPS,
      useFactory: (
        mailboxes: SupportMailboxRepository,
        attempts: MailboxConnectionAttemptStore,
        authorizer: MailboxAuthorizer,
        sealer: SecretSealer,
        mailbox: Mailbox,
        clock: Clock,
        contexts: DomainContextFactory,
        polling: StartMailboxPolling,
        unitOfWork: UnitOfWork,
      ): MailboxConnectionDeps => ({
        mailboxes, attempts, authorizer, sealer, secrets: new CryptoConnectionSecrets(), mailbox, clock, contexts, unitOfWork, logger: new NestAppLogger('MailboxConnection'),
        onConnected: (connected) => polling.execute(connected),
      }),
      inject: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX_CONNECTION_ATTEMPTS, MAILBOX_AUTHORIZER, SECRET_SEALER, MAILBOX, CLOCK, DOMAIN_CONTEXT_FACTORY, StartMailboxPolling, UNIT_OF_WORK],
    },
    { provide: StartMailboxConnection, useFactory: (deps: MailboxConnectionDeps) => new StartMailboxConnection(deps), inject: [MAILBOX_CONNECTION_DEPS] },
    { provide: CompleteMailboxConnection, useFactory: (deps: MailboxConnectionDeps) => new CompleteMailboxConnection(deps), inject: [MAILBOX_CONNECTION_DEPS] },
    { provide: DisconnectMailbox, useFactory: (deps: MailboxConnectionDeps) => new DisconnectMailbox(deps), inject: [MAILBOX_CONNECTION_DEPS] },
    { provide: ListMailboxes, useFactory: (mailboxes: SupportMailboxRepository, cursors: MailboxCursorStore) => new ListMailboxes(mailboxes, cursors), inject: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX_CURSORS] },
    // Intake (ADR-0048 §2-6): the poller of each connected mailbox, a recurring task of the scheduler.
    {
      provide: MAILBOX_CURSORS,
      useFactory: (models: TenantModels, tenants: TenantContext) => new MongoMailboxCursorStore(new TenantScopedCollection(models.model<MailboxSyncDoc>('MailboxSync', MailboxSyncSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: StartMailboxPolling, useFactory: (cursors: MailboxCursorStore, scheduler: Scheduler, clock: Clock) => new StartMailboxPolling(cursors, scheduler, clock), inject: [MAILBOX_CURSORS, SCHEDULER, CLOCK] },
    {
      provide: ProcessInboundEmail,
      useFactory: (mailbox: Mailbox, directory: MailboxAddressDirectory, receiveEmail: ReceiveEmail, recordReport: RecordReplyDeliveryReport, models: TenantModels, tenants: TenantContext, clock: Clock, metrics: Metrics | undefined) =>
        new ProcessInboundEmail({
          mailbox, parser: new PostalMimeEmailParser(), directory, intake: new ReceiveEmailIntake(receiveEmail), logger: new NestAppLogger(ProcessInboundEmail.name), metrics: metrics ?? NOOP_METRICS, clock, faults: new InfrastructureIntakeFaults(),
          failures: new MongoIntakeFailureStore(new TenantScopedCollection(models.model<EmailIntakeFailureDoc>('EmailIntakeFailure', EmailIntakeFailureSchema), tenants)),
          // ADR-0061: a delivery report reaches ticketing's RecordReplyDeliveryReport, correlated through the ledger of the sends.
          deliveryReports: {
            parser: new PostalMimeDeliveryReportParser(),
            replies: new RecordReplyDeliveryReportAdapter(recordReport),
            sends: new MongoSentReplyLedger(new TenantScopedCollection(models.model<SentReplyDoc>('SentReply', SentReplySchema), tenants)),
          },
        }),
      inject: [MAILBOX, MAILBOX_ADDRESS_DIRECTORY, ReceiveEmail, RecordReplyDeliveryReport, TENANT_MODELS, TENANT_CONTEXT, CLOCK, { token: METRICS, optional: true }],
    },
    {
      provide: PollMailbox,
      useFactory: (
        mailboxes: SupportMailboxRepository,
        cursors: MailboxCursorStore,
        mailbox: Mailbox,
        process: ProcessInboundEmail,
        contexts: DomainContextFactory,
        clock: Clock,
        config: ConfigType<typeof gmailConfig>,
        metrics: Metrics | undefined,
      ) => new PollMailbox({ mailboxes, cursors, mailbox, process, contexts, clock, logger: new NestAppLogger(PollMailbox.name), metrics: metrics ?? NOOP_METRICS, intervalMs: config.pollIntervalSeconds * 1000 }),
      inject: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX_CURSORS, MAILBOX, ProcessInboundEmail, DOMAIN_CONTEXT_FACTORY, CLOCK, gmailConfig.KEY, { token: METRICS, optional: true }],
    },
    {
      provide: MAILBOX_GAUGES,
      // SP-14: the mailboxes of every tenant location by status, read on a scrape (cached).
      useFactory: (models: TenantModels, clock: Clock, metrics: Metrics | undefined): MongoMailboxGauges<DataLocation> => {
        const gauges = new MongoMailboxGauges(() => models.locations(), (location) => models.modelAt<SupportMailboxDoc>(location, 'SupportMailbox'), new NestAppLogger('Metrics'));
        registerMailboxGauges(metrics ?? NOOP_METRICS, gauges, clock);
        return gauges;
      },
      // After the model provider: the registry knows the model by then.
      inject: [TENANT_MODELS, CLOCK, { token: METRICS, optional: true }, SUPPORT_MAILBOX_MODEL],
    },
    // The way out (ADR-0048 §8-9): the customer channel of e-mail tickets.
    {
      provide: EmailReplyChannel,
      useFactory: (
        mailboxes: SupportMailboxRepository, mailbox: Mailbox, settings: ReplySettingsDirectory, models: TenantModels, tenants: TenantContext, contexts: DomainContextFactory, clock: Clock,
        gmail: ConfigType<typeof gmailConfig>, tenancy: ConfigType<typeof tenancyConfig>, tenantRepository: TenantRepository,
      ) => {
        // ADR-0108 §8: the panel of the organization of the delivery, whose redirect page a reply's links lose on their way to the customer.
        const panels = new PanelOrigins({ tenancy, panelUrl: gmail.panelUrl, tenants: tenantRepository });
        return new EmailReplyChannel({
          mailboxes, mailbox, settings, contexts, clock, logger: new NestAppLogger(EmailReplyChannel.name), tenantId: () => tenants.current(), panelOrigin: () => panels.originOf(tenants.current()),
          ledger: new MongoSentReplyLedger(new TenantScopedCollection(models.model<SentReplyDoc>('SentReply', SentReplySchema), tenants)),
        });
      },
      inject: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX, TICKET_REPLY_SETTINGS_DIRECTORY, TENANT_MODELS, TENANT_CONTEXT, DOMAIN_CONTEXT_FACTORY, CLOCK, gmailConfig.KEY, tenancyConfig.KEY, TENANT_REPOSITORY],
    },
    {
      provide: EmailSystemNoticeChannel,
      useFactory: (
        mailboxes: SupportMailboxRepository, mailbox: Mailbox, models: TenantModels, tenants: TenantContext, contexts: DomainContextFactory, clock: Clock,
        gmail: ConfigType<typeof gmailConfig>, tenancy: ConfigType<typeof tenancyConfig>, tenantRepository: TenantRepository,
      ) => {
        // ADR-0108 §8: the panel of the organization of the run, whose redirect page a notice's addresses lose on their way to the customer.
        const panels = new PanelOrigins({ tenancy, panelUrl: gmail.panelUrl, tenants: tenantRepository });
        return new EmailSystemNoticeChannel({
          mailboxes, mailbox, contexts, clock, logger: new NestAppLogger(EmailSystemNoticeChannel.name), tenantId: () => tenants.current(), panelOrigin: () => panels.originOf(tenants.current()),
          ledger: new MongoSentReplyLedger(new TenantScopedCollection(models.model<SentReplyDoc>('SentReply', SentReplySchema), tenants)),
        });
      },
      inject: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX, TENANT_MODELS, TENANT_CONTEXT, DOMAIN_CONTEXT_FACTORY, CLOCK, gmailConfig.KEY, tenancyConfig.KEY, TENANT_REPOSITORY],
    },
    EmailTaskRegistration,
    {
      provide: RegisterMailbox,
      useFactory: (mailboxes: SupportMailboxRepository, products: MailboxProductDirectory, contexts: DomainContextFactory) => new RegisterMailbox(mailboxes, products, contexts),
      inject: [SUPPORT_MAILBOX_REPOSITORY, PRODUCT_EXISTENCE_DIRECTORY, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: UpdateMailbox, useFactory: (mailboxes: SupportMailboxRepository, contexts: DomainContextFactory) => new UpdateMailbox(mailboxes, contexts), inject: [SUPPORT_MAILBOX_REPOSITORY, DOMAIN_CONTEXT_FACTORY] },
  ],
  exports: [SUPPORT_MAILBOX_REPOSITORY, MAILBOX_ADDRESS_DIRECTORY, MAILBOX, PollMailbox, INSTALLATION_GMAIL_CLIENT, DisconnectMailbox],
})
export class EmailModule {}
