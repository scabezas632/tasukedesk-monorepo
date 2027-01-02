import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { Connection, Model } from 'mongoose';
import { IdentityModule } from '../identity/identity.module.js';
import { AgentStoreModule } from '../identity/agent-store.module.js';
import { AGENT_MODEL } from '../identity/identity.tokens.js';
import type { AgentDoc } from '../identity/infrastructure/persistence/agent.schema.js';
import { SlackUserDirectory } from './application/slack-user-directory.js';
import { PostSlackThreadUpdate } from './application/post-slack-thread-update.js';
import type { ChannelPace, TicketDigests, TicketSharedFields } from './application/ports/slack-threads.js';
import { SlackThreadEventsHandler } from './infrastructure/messaging/slack-thread-events.handler.js';
import { SlackThreadUpdateTaskHandler } from './infrastructure/messaging/slack-thread-update.task-handler.js';
import { MongoSlackThreads, SlackThreadSchema } from './infrastructure/persistence/mongo-slack-threads.js';
import type { SlackThreadDoc } from './infrastructure/persistence/mongo-slack-threads.js';
import { InMemoryChannelPace } from './infrastructure/threads/in-memory-channel-pace.js';
import { MrkdwnThreadComposer } from './infrastructure/threads/mrkdwn-thread-composer.js';
import { StoreTicketDigests } from './infrastructure/ticket-digests.js';
import { CachedSlackChannelAudiences } from './infrastructure/web-api/slack-channel-audiences.js';
import { WebApiSlackPoster } from './infrastructure/web-api/slack-poster.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IntegrationContentSwitch } from '../installation/application/integration-content.js';
import { McpClientSwitch } from '../installation/application/mcp-clients.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import { COMPANY_REPOSITORY, CONTACT_REPOSITORY } from '../contacts/contacts.tokens.js';
import type { ContactRepository } from '../contacts/domain/contact.repository.js';
import type { CompanyRepository } from '../contacts/domain/company.repository.js';
import { AGENT_ACTORS, AGENT_NOTICE_PROFILES, TICKET_AGENT_DIRECTORY } from '../identity/identity.tokens.js';
import type { AgentNoticeProfiles } from './application/ports/agent-notice-profiles.js';
import { GetMySlackDirectMessages } from './application/slack-direct-message-availability.js';
import { SlackDirectMessageUsers } from './application/slack-direct-message-users.js';
import { SlackDirectMessagesSwitch } from '../installation/application/slack-direct-messages-setting.js';
import { SlackDirectMessagesController } from './infrastructure/http/slack-direct-messages.controller.js';
import { WebApiSlackUsersByEmail } from './infrastructure/web-api/slack-users-by-email.js';
import { PRODUCT_REPOSITORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY } from '../products/products.tokens.js';
import type { CustomFieldFormDirectory } from '../ticketing/application/ports/custom-field-form.directory.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { AgentDirectory } from '../ticketing/application/ports/agent.directory.js';
import type { AttachmentRepository } from '../ticketing/domain/attachment.repository.js';
import type { MessageRepository } from '../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { ATTACHMENT_REPOSITORY, MESSAGE_REPOSITORY, TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import { TenantAgentsByEmail } from './infrastructure/agents-by-email.directory.js';
import { WebApiSlackUserProfiles } from './infrastructure/web-api/slack-user-profiles.js';
import { ProductsModule } from '../products/products.module.js';
import { TEAM_REPOSITORY } from '../products/products.tokens.js';
import type { TeamRepository } from '../products/domain/team.repository.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { AgentAuthGuard } from '../identity/infrastructure/http/agent-auth.guard.js';
import { SingleModeGuard } from '../installation/infrastructure/http/single-mode.guard.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { tenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { Clock } from '../shared/kernel/clock.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { SlackTokenVerifier } from './application/ports/slack-app.js';
import { ConnectSlackApp, DisconnectSlackApp, GetSlackApp, SetSlackSigningSecret } from './application/slack-app.js';
import { SLACKBOT_MCP_PATH } from './application/slack-app-manifest.js';
import { SlackAppController } from './infrastructure/http/slack-app.controller.js';
import { SlackChannelsController, SlackTriageChannelController } from './infrastructure/http/slack-channels.controller.js';
import { ChooseSlackChannel, GetSlackChannel, ListSlackChannels } from './application/slack-channels.js';
import type { SlackChannelBindings, SlackChannelDirectory, SlackTargetDirectory } from './application/ports/slack-channels.js';
import { MongoSlackChannelBindings, SlackChannelBindingSchema } from './infrastructure/persistence/mongo-slack-channel-bindings.js';
import type { SlackChannelBindingDoc } from './infrastructure/persistence/mongo-slack-channel-bindings.js';
import { ProductsSlackTargetDirectory } from './infrastructure/slack-target.directory.js';
import { WebApiSlackChannelDirectory } from './infrastructure/web-api/slack-channel-directory.js';
import { InstallationSlackApp } from './infrastructure/installation-slack-app.js';
import { SlackAppModule } from './slack-app.module.js';
import { slackConfig } from './infrastructure/slack.config.js';
import { WebApiSlackTokenVerifier } from './infrastructure/web-api/slack-token-verifier.js';
import { SlackWebClients } from './infrastructure/web-api/slack-web-clients.js';
import { InboxedEnvelopeSink } from './infrastructure/inbound/inboxed-envelope.sink.js';
import { DirectorySlackActors } from './infrastructure/inbound/directory-slack-actors.js';
import { slackInboundCopyOf } from './infrastructure/inbound/slack-inbound-copy.js';
import { SlackInboundTranslator } from './infrastructure/inbound/slack-inbound.translator.js';
import { SlackHomeInteractions } from './infrastructure/inbound/slack-home-interactions.js';
import type { SlackInboundUseCases } from './infrastructure/inbound/slack-inbound.translator.js';
import { MongoSlackEnvelopeInbox, SlackInboxSchema } from './infrastructure/persistence/mongo-slack-envelope-inbox.js';
import type { SlackInboxDoc } from './infrastructure/persistence/mongo-slack-envelope-inbox.js';
import { WebApiSlackResponder } from './infrastructure/web-api/slack-responder.js';
import { ActorRefAssembler } from '../identity/application/actor-ref.assembler.js';
import type { AgentRepository } from '../identity/domain/agent.repository.js';
import { AGENT_REPOSITORY } from '../identity/identity.tokens.js';
import { EscalationsModule } from '../escalations/escalations.module.js';
import { EscalateTicket } from '../escalations/application/escalate-ticket.js';
import { AddEscalationNote, ProvideEscalationInformation, RedirectEscalation, RequestEscalationInformation, ReturnEscalation, TakeEscalation } from '../escalations/application/escalation-actions.js';
import type { EscalationRepository } from '../escalations/domain/escalation.repository.js';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { ESCALATION_REPOSITORY } from '../escalations/escalations.tokens.js';
import { GetEscalation, ListMyHelpDeskEscalations, ListTeamEscalations, ListTicketEscalations } from '../escalations/application/escalation-queries.js';
import { LinkTicketToEscalation } from '../escalations/application/link-ticket-to-escalation.js';
import { UnlinkTicketFromEscalation } from '../escalations/application/unlink-ticket-from-escalation.js';
import { CountTicketsByStatus } from '../ticketing/application/count-tickets-by-status.js';
import { ListTickets } from '../ticketing/application/list-tickets.js';
import { ComposeSlackHome } from './application/compose-slack-home.js';
import { PublishSlackHome } from './application/publish-slack-home.js';
import { BlockKitHomeViews } from './infrastructure/home/block-kit-home-views.js';
import { RepositoryHomeTeams } from './infrastructure/home/repository-home-teams.js';
import { WebApiSlackHomePublisher } from './infrastructure/web-api/slack-home-publisher.js';
import type { HomePublishPace, SlackHomeViewers } from './application/ports/slack-home.js';
import { InMemoryHomePublishPace } from './infrastructure/home/in-memory-home-publish-pace.js';
import { SlackHomeRefreshTaskHandler } from './infrastructure/messaging/slack-home-refresh.task-handler.js';
import { SlackHomeRefresher } from './infrastructure/messaging/slack-home-refresher.handler.js';
import { SlackDirectMessageNotices } from './infrastructure/messaging/slack-direct-message-notices.handler.js';
import { SlackDirectMessageTaskHandler } from './infrastructure/messaging/slack-direct-message.task-handler.js';
import { WebApiSlackDirectMessagePoster } from './infrastructure/web-api/slack-direct-message-poster.js';
import { SendNoticeDirectMessage } from './application/send-notice-direct-message.js';
import type { SlackDirectMessagePoster } from './application/ports/slack-direct-message-poster.js';
import type { NoticesForDirectMessage } from './application/ports/notice-for-direct-message.js';
import { NotificationsNoticeForDirectMessage } from '../notifications/infrastructure/notice-for-direct-message.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AGENT_NOTIFICATIONS } from '../notifications/notifications.tokens.js';
import { NOTIFIED_TICKET_DIRECTORY } from '../notifications/notifications.tokens.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import type { AgentNotificationRepository } from '../notifications/domain/agent-notification.repository.js';
import type { NotifiedTicketDirectory } from '../notifications/application/ports/notified-ticket.directory.js';
import { RepositoryHomeAudience } from './infrastructure/home/repository-home-audience.js';
import { MongoSlackHomeViewers, SlackHomeViewSchema } from './infrastructure/persistence/mongo-slack-home-viewers.js';
import type { SlackHomeViewDoc } from './infrastructure/persistence/mongo-slack-home-viewers.js';
import { GetStatusCatalog } from '../products/application/get-status-catalog.js';
import { GetWorkflowVersion } from '../products/application/get-workflow-version.js';
import { ListTeams } from '../products/application/list-teams.js';
import { AddInternalNote } from '../ticketing/application/add-internal-note.js';
import { AssignTicket } from '../ticketing/application/assign-ticket.js';
import { CancelReplyDelivery } from '../ticketing/application/cancel-reply-delivery.js';
import { GetTicket } from '../ticketing/application/get-ticket.js';
import { ReplyToCustomer } from '../ticketing/application/reply-to-customer.js';
import { SendReplyNow } from '../ticketing/application/send-reply-now.js';
import { TransitionTicket } from '../ticketing/application/transition-ticket.js';
import { DEFAULT_TENANT_ID } from '../shared/infrastructure/tenancy/default-tenant.js';
import type { SlackEnvelopeSink } from './application/ports/slack-envelope.js';
import { MongoSlackConnectionLease } from './infrastructure/socket/mongo-slack-connection-lease.js';
import { SlackConnectionLifecycle } from './infrastructure/socket/slack-connection.lifecycle.js';
import { SlackConnectionSupervisor } from './infrastructure/socket/slack-connection.supervisor.js';
import { SocketModeOpener } from './infrastructure/socket/socket-mode.opener.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { SLACK_DIRECT_MESSAGE_NOTICES, SLACK_DIRECT_MESSAGE_PACE, SLACK_DIRECT_MESSAGE_TASKS, SLACK_HOME, SLACK_HOME_PACE, SLACK_HOME_REFRESHER, SLACK_HOME_REFRESH_TASKS, SLACK_HOME_VIEWERS, SLACK_NOTE_ECHOES, SLACK_USE_CASES, SLACK_THREAD_EVENTS, SLACK_THREAD_ORDER, SLACK_THREAD_UPDATE_TASKS, SLACK_TICKET_DIGESTS } from './slack.tokens.js';
import { MongoSlackNoteEchoes, SlackNoteEchoSchema } from './infrastructure/persistence/mongo-slack-note-echoes.js';
import type { SlackNoteEchoDoc } from './infrastructure/persistence/mongo-slack-note-echoes.js';
import type { SlackNoteEchoes, SlackThreadOrder } from './application/ports/slack-threads.js';
import { MongoSlackThreadOrder, SlackThreadCursorSchema } from './infrastructure/persistence/mongo-slack-thread-order.js';
import type { SlackThreadCursorDoc } from './infrastructure/persistence/mongo-slack-thread-order.js';
import { externalCopyRegistration, ExternalCopiesModule } from '../privacy/external-copies.module.js';
import { SlackExternalCopies } from './infrastructure/persistence/slack-external-copies.js';
import { MongoSlackDirectMessages, SlackDirectMessageSchema } from './infrastructure/persistence/mongo-slack-direct-messages.js';
import type { SlackDirectMessageDoc } from './infrastructure/persistence/mongo-slack-direct-messages.js';
import { WebApiSlackCleaner } from './infrastructure/web-api/slack-cleaner.js';
import { RemoveSlackCopy } from './application/remove-slack-copy.js';
import { INSTALLATION_SLACK_APP, SLACK_CHANNEL_BINDINGS, SLACK_CHANNEL_DIRECTORY, SLACK_CONNECTION_SUPERVISOR, SLACK_ENVELOPE_SINK, SLACK_TEAM_PRODUCTS, SLACK_TOKEN_VERIFIER, SLACK_WEB_CLIENTS } from './slack.tokens.js';

/** ADR-0037: whether the installation has a Slack app connected; without one nothing is scheduled or posted. */
const connectedOf = (app: InstallationSlackApp) => (): boolean => app.tokens() !== undefined;

/** Registers the consumer of the ticketing events and the handler of the post tasks before the dispatcher and the scheduler start. */
@Injectable()
class SlackHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(SLACK_THREAD_EVENTS) private readonly threadEvents: SlackThreadEventsHandler,
    @Inject(SLACK_THREAD_UPDATE_TASKS) private readonly threadTasks: SlackThreadUpdateTaskHandler,
    @Inject(SLACK_HOME_REFRESH_TASKS) private readonly homeTasks: SlackHomeRefreshTaskHandler,
    @Inject(SLACK_HOME_REFRESHER) private readonly homeEvents: SlackHomeRefresher,
    @Inject(SLACK_DIRECT_MESSAGE_NOTICES) private readonly directMessageEvents: SlackDirectMessageNotices,
    @Inject(SLACK_DIRECT_MESSAGE_TASKS) private readonly directMessageTasks: SlackDirectMessageTaskHandler,
  ) {}

  onModuleInit(): void {
    this.events.register(this.threadEvents);
    this.events.register(this.homeEvents);
    this.events.register(this.directMessageEvents);
    this.tasks.register(this.threadTasks);
    this.tasks.register(this.homeTasks);
    this.tasks.register(this.directMessageTasks);
  }
}

/**
 * Slack, an optional integration of the agents (ADR-0037, ADR-0054): the installation's own app, its two tokens saved sealed from the «Instalación» page. An
 * installation without them runs without Slack: nothing here is required by any use case of another context.
 */
@Module({
  imports: [MongoModule, EventingModule, SchedulingModule, SharedModule, SecretSealingModule, ExternalCopiesModule, IdentityModule, AgentStoreModule, ProductsModule, ContactsModule, TicketStoreModule, TicketingModule, EscalationsModule, EscalationStoreModule, IntegrationSettingsModule, NotificationsModule, SlackAppModule, ConfigModule.forFeature(slackConfig), ConfigModule.forFeature(tenancyConfig), ConfigModule.forFeature(apiPublicUrlConfig)],
  controllers: [SlackAppController, SlackChannelsController, SlackTriageChannelController, SlackDirectMessagesController],
  providers: [
    // ADR-0191 §7: the threads that say what a ticket says.
    externalCopyRegistration(
      'slack',
      (models: TenantModels, tenants: TenantContext, clients: SlackWebClients, app: InstallationSlackApp, clock: Clock) => {
        const threads = new TenantScopedCollection(models.model<SlackThreadDoc>('SlackThread', SlackThreadSchema), tenants);
        const directMessages = new MongoSlackDirectMessages(new TenantScopedCollection(models.model<SlackDirectMessageDoc>('SlackDirectMessage', SlackDirectMessageSchema), tenants));
        const removal = new RemoveSlackCopy({ threads: new MongoSlackThreads(threads), directMessages, cleaner: new WebApiSlackCleaner(clients, app), clock });
        return new SlackExternalCopies(threads, new TenantScopedCollection(models.model<SlackChannelBindingDoc>('SlackChannelBinding', SlackChannelBindingSchema), tenants), directMessages, removal);
      },
      [TENANT_MODELS, TENANT_CONTEXT, SLACK_WEB_CLIENTS, INSTALLATION_SLACK_APP, CLOCK],
    ),
    AgentAuthGuard,
    SingleModeGuard,
    { provide: SLACK_WEB_CLIENTS, useFactory: (config: ConfigType<typeof slackConfig>) => new SlackWebClients({ apiUrl: config.apiUrl, timeoutMs: config.timeoutMs }), inject: [slackConfig.KEY] },
    // ADR-0140 §3: the Slack user of an agent's e-mail (their own workspace only), cached per organization, and whether the signed-in agent can receive direct messages.
    {
      provide: SlackDirectMessageUsers,
      useFactory: (clients: SlackWebClients, app: InstallationSlackApp, clock: Clock) => new SlackDirectMessageUsers(new WebApiSlackUsersByEmail(clients, app), clock),
      inject: [SLACK_WEB_CLIENTS, INSTALLATION_SLACK_APP, CLOCK],
    },
    {
      provide: GetMySlackDirectMessages,
      useFactory: (app: InstallationSlackApp, organizationSwitch: SlackDirectMessagesSwitch, profiles: AgentNoticeProfiles, users: SlackDirectMessageUsers) =>
        new GetMySlackDirectMessages(connectedOf(app), organizationSwitch, profiles, users),
      inject: [INSTALLATION_SLACK_APP, SlackDirectMessagesSwitch, AGENT_NOTICE_PROFILES, SlackDirectMessageUsers],
    },
    { provide: SLACK_TOKEN_VERIFIER, useFactory: (clients: SlackWebClients): SlackTokenVerifier => new WebApiSlackTokenVerifier(clients), inject: [SLACK_WEB_CLIENTS] },
    {
      provide: GetSlackApp,
      // ADR-0077 §7: the manifest shows the Slackbot MCP server while the organization enables Slackbot, at the API's public address (ADR-0103 §1, §9).
      useFactory: (app: InstallationSlackApp, clients: McpClientSwitch, address: ConfigType<typeof apiPublicUrlConfig>) =>
        new GetSlackApp(app, async () => ((await clients.isEnabled('slackbot')) ? `${address.publicUrl ?? 'https://<PUBLIC_URL>'}${SLACKBOT_MCP_PATH}` : undefined)),
      inject: [INSTALLATION_SLACK_APP, McpClientSwitch, apiPublicUrlConfig.KEY],
    },
    { provide: SetSlackSigningSecret, useFactory: (app: InstallationSlackApp) => new SetSlackSigningSecret(app), inject: [INSTALLATION_SLACK_APP] },
    {
      provide: ConnectSlackApp,
      useFactory: (app: InstallationSlackApp, verifier: SlackTokenVerifier, clock: Clock) => new ConnectSlackApp(app, verifier, clock),
      inject: [INSTALLATION_SLACK_APP, SLACK_TOKEN_VERIFIER, CLOCK],
    },
    { provide: DisconnectSlackApp, useFactory: (app: InstallationSlackApp) => new DisconnectSlackApp(app), inject: [INSTALLATION_SLACK_APP] },
    // ADR-0054 §1 and §5, SP-19: each envelope is recorded in the inbox before its acknowledgement, then translated into a use case's command with the
    // agent the Slack user maps to. The installation is self-hosted (Slack is single mode only): its organization is the default one.
    {
      provide: SLACK_USE_CASES,
      useFactory: (
        addNote: AddInternalNote, assign: AssignTicket, transition: TransitionTicket, reply: ReplyToCustomer, cancelReply: CancelReplyDelivery, sendReplyNow: SendReplyNow, getTicket: GetTicket,
        escalate: EscalateTicket, listEscalations: ListTicketEscalations, takeEscalation: TakeEscalation, requestInformation: RequestEscalationInformation,
        returnEscalation: ReturnEscalation, redirectEscalation: RedirectEscalation, listTeams: ListTeams, workflowVersion: GetWorkflowVersion, statusCatalog: GetStatusCatalog,
        addEscalationNote: AddEscalationNote, provideInformation: ProvideEscalationInformation,
      ): SlackInboundUseCases => ({
        addNote, assign, transition, reply, cancelReply, sendReplyNow, getTicket, escalate, listEscalations, takeEscalation, requestInformation, returnEscalation, redirectEscalation, listTeams, workflowVersion, statusCatalog,
        addEscalationNote, provideInformation,
      }),
      inject: [
        AddInternalNote, AssignTicket, TransitionTicket, ReplyToCustomer, CancelReplyDelivery, SendReplyNow, GetTicket,
        EscalateTicket, ListTicketEscalations, TakeEscalation, RequestEscalationInformation, ReturnEscalation, RedirectEscalation,
        ListTeams, GetWorkflowVersion, GetStatusCatalog, AddEscalationNote, ProvideEscalationInformation,
      ],
    },
    // ADR-0074: the Home tab, read as the agent with the panel's own use cases and policies, published with views.publish (no scope of its own).
    {
      provide: SLACK_HOME,
      useFactory: (
        listTickets: ListTickets,
        countTickets: CountTicketsByStatus,
        myEscalations: ListMyHelpDeskEscalations,
        teamEscalations: ListTeamEscalations,
        digests: TicketDigests,
        teams: TeamRepository,
        clients: SlackWebClients,
        app: InstallationSlackApp,
        config: ConfigType<typeof slackConfig>,
        clock: Clock,
        pace: HomePublishPace,
        scheduler: Scheduler,
      ): PublishSlackHome => {
        const logger = new NestAppLogger('SlackHome');
        return new PublishSlackHome({
          compose: new ComposeSlackHome({ listTickets, countTickets, myEscalations, teamEscalations, digests, teams: new RepositoryHomeTeams(teams), clock, logger }),
          views: new BlockKitHomeViews(config.locale, config.panelUrl),
          publisher: new WebApiSlackHomePublisher(clients, app),
          pace,
          scheduler,
          clock,
          logger,
        });
      },
      inject: [ListTickets, CountTicketsByStatus, ListMyHelpDeskEscalations, ListTeamEscalations, SLACK_TICKET_DIGESTS, TEAM_REPOSITORY, SLACK_WEB_CLIENTS, INSTALLATION_SLACK_APP, slackConfig.KEY, CLOCK, SLACK_HOME_PACE, SCHEDULER],
    },
    { provide: SLACK_HOME_PACE, useFactory: (): HomePublishPace => new InMemoryHomePublishPace() },
    // ADR-0074 §5: one Slack user's Home published again, mapped and read when the task runs, at the pace of the installation.
    {
      provide: SLACK_HOME_REFRESH_TASKS,
      useFactory: (app: InstallationSlackApp, users: SlackUserDirectory, agents: AgentRepository, assembler: ActorRefAssembler, tenants: TenantContext, publish: PublishSlackHome, viewers: SlackHomeViewers, pace: HomePublishPace, clock: Clock) =>
        new SlackHomeRefreshTaskHandler({ connected: connectedOf(app), actors: new DirectorySlackActors(users, agents, assembler, () => tenants.current()), publish, viewers, pace, clock }),
      inject: [INSTALLATION_SLACK_APP, SlackUserDirectory, AGENT_REPOSITORY, ActorRefAssembler, TENANT_CONTEXT, SLACK_HOME, SLACK_HOME_VIEWERS, SLACK_HOME_PACE, CLOCK],
    },
    // ADR-0074 §5: the facts that change someone's Home schedule its republication, for who opened it in the last 14 days.
    {
      provide: SLACK_HOME_REFRESHER,
      useFactory: (scheduler: Scheduler, app: InstallationSlackApp, tickets: TicketRepository, teams: TeamRepository, viewers: SlackHomeViewers, clock: Clock) =>
        new SlackHomeRefresher({ scheduler, connected: connectedOf(app), audience: new RepositoryHomeAudience(tickets, teams), viewers, clock }),
      inject: [SCHEDULER, INSTALLATION_SLACK_APP, TICKET_REPOSITORY, TEAM_REPOSITORY, SLACK_HOME_VIEWERS, CLOCK],
    },
    // ADR-0074 §5, §6: who opened the Home in the last 14 days (ids and instants), the only ones a republication goes to.
    {
      provide: SLACK_HOME_VIEWERS,
      useFactory: (models: TenantModels, tenants: TenantContext): SlackHomeViewers =>
        new MongoSlackHomeViewers(new TenantScopedCollection(models.model<SlackHomeViewDoc>('SlackHomeView', SlackHomeViewSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: SLACK_ENVELOPE_SINK,
      useFactory: (
        useCases: SlackInboundUseCases,
        users: SlackUserDirectory,
        agents: AgentRepository,
        assembler: ActorRefAssembler,
        tenants: TenantContext,
        models: TenantModels,
        clients: SlackWebClients,
        app: InstallationSlackApp,
        channels: SlackChannelDirectory,
        echoes: SlackNoteEchoes,
        config: ConfigType<typeof slackConfig>,
        clock: Clock,
        bindings: SlackChannelBindings,
        home: PublishSlackHome,
        myEscalations: ListMyHelpDeskEscalations,
        getEscalation: GetEscalation,
        linkTicket: LinkTicketToEscalation,
        unlinkTicket: UnlinkTicketFromEscalation,
        digests: TicketDigests,
        viewers: SlackHomeViewers,
      ): SlackEnvelopeSink => {
        const homeUseCases = { myEscalations, getEscalation, linkTicket, unlinkTicket };
        const logger = new NestAppLogger('SlackInbound');
        const actors = new DirectorySlackActors(users, agents, assembler, () => tenants.current());
        const copy = slackInboundCopyOf(config.locale);
        const responder = new WebApiSlackResponder(clients, app, logger);
        const translator = new SlackInboundTranslator({
          useCases,
          actors,
          audiences: new CachedSlackChannelAudiences(channels, clock, () => app.current()?.workspace.teamId),
          threads: new MongoSlackThreads(new TenantScopedCollection(models.model<SlackThreadDoc>('SlackThread', SlackThreadSchema), tenants)),
          bindings,
          echoes,
          responder,
          copy,
          clock,
          logger,
          panelUrl: config.panelUrl,
          home: new SlackHomeInteractions({
            tenantId: DEFAULT_TENANT_ID,
            actors,
            publish: home,
            useCases: { takeEscalation: useCases.takeEscalation, getTicket: useCases.getTicket, listTeams: useCases.listTeams, ...homeUseCases },
            responder,
            digests,
            copy,
            viewers,
            clock,
            logger,
          }),
        });
        const inbox = new MongoSlackEnvelopeInbox(new TenantScopedCollection(models.model<SlackInboxDoc>('SlackInbox', SlackInboxSchema), tenants));
        return new InboxedEnvelopeSink({ inbox, translator, tenants, tenantId: DEFAULT_TENANT_ID, clock, logger });
      },
      inject: [
        SLACK_USE_CASES, SlackUserDirectory, AGENT_REPOSITORY, ActorRefAssembler, TENANT_CONTEXT, TENANT_MODELS, SLACK_WEB_CLIENTS, INSTALLATION_SLACK_APP, SLACK_CHANNEL_DIRECTORY, SLACK_NOTE_ECHOES, slackConfig.KEY, CLOCK, SLACK_CHANNEL_BINDINGS, SLACK_HOME,
        ListMyHelpDeskEscalations, GetEscalation, LinkTicketToEscalation, UnlinkTicketFromEscalation, SLACK_TICKET_DIGESTS, SLACK_HOME_VIEWERS,
      ],
    },
    {
      provide: SLACK_CONNECTION_SUPERVISOR,
      useFactory: (app: InstallationSlackApp, directory: Connection, sink: SlackEnvelopeSink, clock: Clock, config: ConfigType<typeof slackConfig>) => {
        const logger = new NestAppLogger('SlackConnection');
        return new SlackConnectionSupervisor(app, new MongoSlackConnectionLease(directory), new SocketModeOpener({ apiUrl: config.apiUrl, logger }), sink, clock, logger, {
          holderId: `${hostname()}:${process.pid}:${randomUUID()}`,
        });
      },
      inject: [INSTALLATION_SLACK_APP, DIRECTORY_CONNECTION, SLACK_ENVELOPE_SINK, CLOCK, slackConfig.KEY],
    },
    SlackConnectionLifecycle,
    // docs/06: the channel of each product, team and the triage queue, chosen from the channels the bot was invited to.
    {
      provide: SLACK_CHANNEL_DIRECTORY,
      useFactory: (clients: SlackWebClients, app: InstallationSlackApp): SlackChannelDirectory => new WebApiSlackChannelDirectory(clients, app),
      inject: [SLACK_WEB_CLIENTS, INSTALLATION_SLACK_APP],
    },
    {
      provide: SLACK_CHANNEL_BINDINGS,
      useFactory: (models: TenantModels, tenants: TenantContext): SlackChannelBindings =>
        new MongoSlackChannelBindings(new TenantScopedCollection(models.model<SlackChannelBindingDoc>('SlackChannelBinding', SlackChannelBindingSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: SLACK_TEAM_PRODUCTS,
      useFactory: (products: ProductRepository, teams: TeamRepository): SlackTargetDirectory => new ProductsSlackTargetDirectory(products, teams),
      inject: [PRODUCT_REPOSITORY, TEAM_REPOSITORY],
    },
    { provide: ListSlackChannels, useFactory: (directory: SlackChannelDirectory) => new ListSlackChannels(directory), inject: [SLACK_CHANNEL_DIRECTORY] },
    { provide: GetSlackChannel, useFactory: (bindings: SlackChannelBindings, teams: SlackTargetDirectory) => new GetSlackChannel(bindings, teams), inject: [SLACK_CHANNEL_BINDINGS, SLACK_TEAM_PRODUCTS] },
    {
      provide: ChooseSlackChannel,
      useFactory: (bindings: SlackChannelBindings, directory: SlackChannelDirectory, teams: SlackTargetDirectory, clock: Clock) => new ChooseSlackChannel(bindings, directory, teams, clock),
      inject: [SLACK_CHANNEL_BINDINGS, SLACK_CHANNEL_DIRECTORY, SLACK_TEAM_PRODUCTS, CLOCK],
    },
    // ADR-0054 §5: the Slack user who acts, mapped to an active agent by e-mail. SP-19's inbound translator is its first user.
    {
      provide: SlackUserDirectory,
      useFactory: (clients: SlackWebClients, app: InstallationSlackApp, agents: Model<AgentDoc>, tenants: TenantContext, clock: Clock) =>
        new SlackUserDirectory(new WebApiSlackUserProfiles(clients, app), new TenantAgentsByEmail(new TenantScopedCollection(agents, tenants)), clock),
      inject: [SLACK_WEB_CLIENTS, INSTALLATION_SLACK_APP, AGENT_MODEL, TENANT_CONTEXT, CLOCK],
    },
    // docs/06, ADR-0054 §8: a thread per ticket, its updates as replies, posted by the scheduler at each channel's pace.
    {
      provide: SLACK_TICKET_DIGESTS,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        products: ProductRepository,
        companies: CompanyRepository,
        agents: AgentDirectory,
        escalations: EscalationRepository,
        contacts: ContactRepository,
        attachments: AttachmentRepository,
        customFields: CustomFieldFormDirectory,
        config: ConfigType<typeof slackConfig>,
      ): TicketDigests & TicketSharedFields => new StoreTicketDigests({ tickets, messages, products, companies, agents, escalations, contacts, attachments, customFields }, config.locale),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, PRODUCT_REPOSITORY, COMPANY_REPOSITORY, TICKET_AGENT_DIRECTORY, ESCALATION_REPOSITORY, CONTACT_REPOSITORY, ATTACHMENT_REPOSITORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, slackConfig.KEY],
    },
    {
      provide: SLACK_NOTE_ECHOES,
      useFactory: (models: TenantModels, tenants: TenantContext): SlackNoteEchoes =>
        new MongoSlackNoteEchoes(new TenantScopedCollection(models.model<SlackNoteEchoDoc>('SlackNoteEcho', SlackNoteEchoSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: PostSlackThreadUpdate,
      useFactory: (
        app: InstallationSlackApp,
        digests: TicketDigests & TicketSharedFields,
        bindings: SlackChannelBindings,
        models: TenantModels,
        tenants: TenantContext,
        clients: SlackWebClients,
        channels: SlackChannelDirectory,
        config: ConfigType<typeof slackConfig>,
        clock: Clock,
        echoes: SlackNoteEchoes,
        content: IntegrationContentSwitch,
      ) =>
        new PostSlackThreadUpdate({
          connected: connectedOf(app),
          tickets: digests,
          fields: digests,
          bindings,
          threads: new MongoSlackThreads(new TenantScopedCollection(models.model<SlackThreadDoc>('SlackThread', SlackThreadSchema), tenants)),
          poster: new WebApiSlackPoster(clients, app),
          pace: new InMemoryChannelPace(),
          audiences: new CachedSlackChannelAudiences(channels, clock, () => app.current()?.workspace.teamId),
          composer: new MrkdwnThreadComposer(config.locale, config.panelUrl),
          echoes,
          content,
          clock,
          logger: new NestAppLogger('SlackThreads'),
          postTimeoutMs: config.timeoutMs,
        }),
      inject: [INSTALLATION_SLACK_APP, SLACK_TICKET_DIGESTS, SLACK_CHANNEL_BINDINGS, TENANT_MODELS, TENANT_CONTEXT, SLACK_WEB_CLIENTS, SLACK_CHANNEL_DIRECTORY, slackConfig.KEY, CLOCK, SLACK_NOTE_ECHOES, IntegrationContentSwitch],
    },
    {
      provide: SLACK_THREAD_ORDER,
      useFactory: (models: TenantModels, tenants: TenantContext): SlackThreadOrder =>
        new MongoSlackThreadOrder(new TenantScopedCollection(models.model<SlackThreadCursorDoc>('SlackThreadCursor', SlackThreadCursorSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: SLACK_THREAD_EVENTS,
      useFactory: (scheduler: Scheduler, app: InstallationSlackApp, order: SlackThreadOrder) => new SlackThreadEventsHandler(scheduler, connectedOf(app), order),
      inject: [SCHEDULER, INSTALLATION_SLACK_APP, SLACK_THREAD_ORDER],
    },
    {
      provide: SLACK_THREAD_UPDATE_TASKS,
      useFactory: (post: PostSlackThreadUpdate, order: SlackThreadOrder, clock: Clock) => new SlackThreadUpdateTaskHandler(post, order, clock),
      inject: [PostSlackThreadUpdate, SLACK_THREAD_ORDER, CLOCK],
    },
    // ADR-0140 §3: every stored notice schedules one task that may tell it to its agent as a direct message; the task decides when it runs, at the pace of the Slack user.
    {
      provide: SLACK_DIRECT_MESSAGE_NOTICES,
      useFactory: (scheduler: Scheduler, app: InstallationSlackApp, clock: Clock) => new SlackDirectMessageNotices({ scheduler, connected: connectedOf(app), clock }),
      inject: [SCHEDULER, INSTALLATION_SLACK_APP, CLOCK],
    },
    { provide: SLACK_DIRECT_MESSAGE_PACE, useFactory: (): ChannelPace => new InMemoryChannelPace() },
    {
      provide: SendNoticeDirectMessage,
      useFactory: (
        app: InstallationSlackApp,
        organizationSwitch: SlackDirectMessagesSwitch,
        profiles: AgentNoticeProfiles,
        notifications: AgentNotificationRepository,
        agents: AgentActors,
        directory: NotifiedTicketDirectory,
        users: SlackDirectMessageUsers,
        digests: TicketDigests,
        clients: SlackWebClients,
        pace: ChannelPace,
        config: ConfigType<typeof slackConfig>,
        clock: Clock,
        models: TenantModels,
        tenants: TenantContext,
      ) => {
        const notices: NoticesForDirectMessage = new NotificationsNoticeForDirectMessage(notifications, agents, directory);
        const poster: SlackDirectMessagePoster = new WebApiSlackDirectMessagePoster(clients, app);
        return new SendNoticeDirectMessage({
          connected: connectedOf(app),
          organizationSwitch,
          profiles,
          notices,
          users,
          tickets: digests,
          poster,
          sent: new MongoSlackDirectMessages(new TenantScopedCollection(models.model<SlackDirectMessageDoc>('SlackDirectMessage', SlackDirectMessageSchema), tenants)),
          pace,
          defaultLocale: config.locale,
          panelUrl: config.panelUrl,
          clock,
          logger: new NestAppLogger('SlackDirectMessages'),
        });
      },
      inject: [INSTALLATION_SLACK_APP, SlackDirectMessagesSwitch, AGENT_NOTICE_PROFILES, AGENT_NOTIFICATIONS, AGENT_ACTORS, NOTIFIED_TICKET_DIRECTORY, SlackDirectMessageUsers, SLACK_TICKET_DIGESTS, SLACK_WEB_CLIENTS, SLACK_DIRECT_MESSAGE_PACE, slackConfig.KEY, CLOCK, TENANT_MODELS, TENANT_CONTEXT],
    },
    { provide: SLACK_DIRECT_MESSAGE_TASKS, useFactory: (send: SendNoticeDirectMessage) => new SlackDirectMessageTaskHandler(send), inject: [SendNoticeDirectMessage] },
    SlackHandlerRegistration,
  ],
  exports: [SlackAppModule, SlackUserDirectory, SlackDirectMessageUsers, PostSlackThreadUpdate, SLACK_ENVELOPE_SINK],
})
export class SlackModule {}
