import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { linearEventSchemas } from '@tasuke/contracts';
import type { ContactRepository } from '../contacts/domain/contact.repository.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CONTACT_REPOSITORY } from '../contacts/contacts.tokens.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TICKET_AGENT_DIRECTORY, TICKET_INTERNAL_SENDER_DIRECTORY } from '../identity/identity.tokens.js';
import type { InternalSenderDirectory } from '../ticketing/application/ports/internal-sender.directory.js';
import { AddInternalNote } from '../ticketing/application/add-internal-note.js';
import { ReplyToCustomer } from '../ticketing/application/reply-to-customer.js';
import { ImportLinearComment } from './application/import-linear-comment.js';
import type { LinearUsers } from './application/ports/linear-users.js';
import type { LinearCommentRefusalRepository } from './domain/linear-comment-refusal.repository.js';
import { LinearCommentRefusalSchema } from './infrastructure/persistence/linear-comment-refusal.schema.js';
import type { LinearCommentRefusalDoc } from './infrastructure/persistence/linear-comment-refusal.schema.js';
import { MongoLinearCommentRefusalRepository } from './infrastructure/persistence/mongo-linear-comment-refusal.repository.js';
import { IdentityLinearAgentDirectory } from './infrastructure/identity-linear-agent-directory.js';
import { TicketingLinearTicketWriter } from './infrastructure/ticketing-linear-ticket-writer.js';
import type { AgentDirectory } from '../ticketing/application/ports/agent.directory.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../products/domain/status-catalog.repository.js';
import { ProductsModule } from '../products/products.module.js';
import { PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY } from '../products/products.tokens.js';
import type { SecretSealer } from '../shared/application/secret-sealer.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULED_TASK_LOOKUP, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ScheduledTaskLookup } from '../shared/application/scheduler.js';
import { tenancyConfig } from '../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantRepository } from '../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../tenancy/tenancy.tokens.js';
import type { AttachmentRepository } from '../ticketing/domain/attachment.repository.js';
import type { MessageRepository } from '../ticketing/domain/message.repository.js';
import type { TicketRepository } from '../ticketing/domain/ticket.repository.js';
import { externalCopyRegistration, ExternalCopiesModule } from '../privacy/external-copies.module.js';
import { LinearExternalCopies } from './infrastructure/persistence/linear-external-copies.js';
import { StoreTicketTexts } from '../ticketing/infrastructure/store-ticket-texts.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { ATTACHMENT_REPOSITORY, MESSAGE_REPOSITORY, TICKET_REPOSITORY } from '../ticketing/ticketing.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SecretSealingModule } from '../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { RefreshingLinearAccessTokens } from './application/linear-access-tokens.js';
import type { LinearAccessTokens } from './application/linear-access-tokens.js';
import { ListLinearProjects, ListLinearTeams, ListLinearWorkflowStates } from './application/linear-lookups.js';
import type { LinearLookupsDeps } from './application/linear-lookups.js';
import { ConfigureLinearProductLink, GetLinearProductLink, ListLinearProductLinks, UnlinkProductFromLinear } from './application/linear-product-link.js';
import type { LinearProductLinkDeps } from './application/linear-product-link.js';
import type { LinearDirectory } from './application/ports/linear-directory.js';
import type { LinearProductLinkRepository } from './domain/linear-product-link.repository.js';
import { OpenLinearIssue } from './application/open-linear-issue.js';
import { GetLinearTicketIssue, RequestLinearIssue } from './application/linear-ticket-issue-requests.js';
import type { LinearTicketAccess } from './application/ports/linear-ticket-access.js';
import { LinearTicketIssueController } from './infrastructure/http/linear-ticket-issue.controller.js';
import { LinearWebhooksController } from './infrastructure/http/linear-webhooks.controller.js';
import { AcceptLinearWebhook } from './application/accept-linear-webhook.js';
import type { LinearWebhookDeliveries } from './application/ports/linear-webhook-deliveries.js';
import { LINEAR_WEBHOOK_DELIVERY_MODEL, LinearWebhookDeliverySchema, MongoLinearWebhookDeliveries } from './infrastructure/persistence/mongo-linear-webhook-deliveries.js';
import type { LinearWebhookDeliveryDoc } from './infrastructure/persistence/mongo-linear-webhook-deliveries.js';
import { LinearWebhookGate } from './infrastructure/webhooks/linear-webhook-gate.js';
import { LinearAppRevokedHandler, LinearCommentChangeHandler, LinearIssueChangeHandler } from './application/linear-webhook-handlers.js';
import { LinearWebhookRouter } from './application/linear-webhook-router.js';
import { LinearWebhookTaskHandler } from './infrastructure/messaging/linear-webhook-task.handler.js';
import { TicketingLinearTicketAccess } from './infrastructure/ticketing-linear-ticket-access.js';
import { GetTicket } from '../ticketing/application/get-ticket.js';
import type { LinearIssues } from './application/ports/linear-issues.js';
import type { LinearTicketIssueRepository } from './domain/linear-ticket-issue.repository.js';
import { LinearGraphqlIssues } from './infrastructure/linear-graphql.issues.js';
import { ConfiguredLinearPanelLinks } from './infrastructure/linear-panel-links.js';
import { LinearIssueTaskHandler, LinearTicketOpenedHandler, linearIssueTaskKeyOf } from './infrastructure/messaging/linear-ticket-issue.handlers.js';
import { LinearIssueStateTaskHandler, LinearTicketStatusEventsHandler } from './infrastructure/messaging/linear-issue-state.handlers.js';
import { LinearCommentTaskHandler, LinearMessageEventsHandler } from './infrastructure/messaging/linear-ticket-comment.handlers.js';
import { TicketingLinearTicketStatuses } from './infrastructure/ticketing-linear-ticket-statuses.js';
import { PushLinearIssueState } from './application/push-linear-issue-state.js';
import { ApplyLinearIssueState } from './application/apply-linear-issue-state.js';
import type { LinearIssueStateChanges } from './application/ports/linear-issue-state-changes.js';
import { linearDerivedIdOf } from './infrastructure/linear-derived-ids.js';
import { DetachLinearIssue, PostLinearMoveNotice } from './application/end-linear-issue-sync.js';
import { LinearMoveNoticeTaskHandler, LinearTicketMovedHandler } from './infrastructure/messaging/linear-ticket-move.handlers.js';
import { LINEAR_ISSUE_STATE_CHANGE_MODEL, LinearIssueStateChangeSchema, MongoLinearIssueStateChanges } from './infrastructure/persistence/mongo-linear-issue-state-changes.js';
import type { LinearIssueStateChangeDoc } from './infrastructure/persistence/mongo-linear-issue-state-changes.js';
import { TicketingLinearTicketTransitions } from './infrastructure/ticketing-linear-ticket-transitions.js';
import { TransitionTicket } from '../ticketing/application/transition-ticket.js';
import { PostLinearComment } from './application/post-linear-comment.js';
import type { LinearComments } from './application/ports/linear-comments.js';
import type { LinearRemovals } from './application/ports/linear-removals.js';
import { RemoveLinearCopy } from './application/remove-linear-copy.js';
import type { LinearPanelLinks } from './application/ports/linear-ticket-source.js';
import type { LinearCommentLinkRepository } from './domain/linear-comment-link.repository.js';
import { LinearCommentLinkSchema } from './infrastructure/persistence/linear-comment-link.schema.js';
import type { LinearCommentLinkDoc } from './infrastructure/persistence/linear-comment-link.schema.js';
import { MongoLinearCommentLinkRepository } from './infrastructure/persistence/mongo-linear-comment-link.repository.js';
import { LinearTicketIssueSchema } from './infrastructure/persistence/linear-ticket-issue.schema.js';
import type { LinearTicketIssueDoc } from './infrastructure/persistence/linear-ticket-issue.schema.js';
import { MongoLinearTicketIssueRepository } from './infrastructure/persistence/mongo-linear-ticket-issue.repository.js';
import { TicketingLinearTicketSource } from './infrastructure/ticketing-linear-ticket-source.js';
import { CompleteLinearConnection, DisconnectLinear, GetLinearConnection, StartLinearConnection } from './application/linear-connection.js';
import type { LinearConnectionDeps } from './application/linear-connection.js';
import type { LinearConnectionAttemptStore } from './application/ports/linear-connection-attempts.js';
import type { LinearAuthorizer } from './application/ports/linear-oauth.js';
import type { LinearConnectionRepository } from './domain/linear-connection.repository.js';
import { CryptoLinearSecrets } from './infrastructure/crypto-linear-secrets.js';
import { LinearConnectionController } from './infrastructure/http/linear-connection.controller.js';
import { LinearLookupsController } from './infrastructure/http/linear-lookups.controller.js';
import { LinearProductLinkController, LinearProductLinksController } from './infrastructure/http/linear-product-link.controller.js';
import { LinearProductLinkSchema } from './infrastructure/persistence/linear-product-link.schema.js';
import type { LinearProductLinkDoc } from './infrastructure/persistence/linear-product-link.schema.js';
import { MongoLinearProductLinkRepository } from './infrastructure/persistence/mongo-linear-product-link.repository.js';
import { ProductsLinearCatalog } from './infrastructure/products-linear-catalog.js';
import { LinearGraphqlDirectory } from './infrastructure/linear-graphql.directory.js';
import { linearConfig } from './infrastructure/linear.config.js';
import { LinearOAuthClient } from './infrastructure/linear-oauth.client.js';
import { LinearConnectionSchema } from './infrastructure/persistence/linear-connection.schema.js';
import type { LinearConnectionDoc } from './infrastructure/persistence/linear-connection.schema.js';
import { LinearConnectionAttemptSchema, MongoLinearConnectionAttemptStore } from './infrastructure/persistence/mongo-linear-connection-attempt.store.js';
import type { LinearConnectionAttemptDoc } from './infrastructure/persistence/mongo-linear-connection-attempt.store.js';
import { MongoLinearConnectionRepository } from './infrastructure/persistence/mongo-linear-connection.repository.js';
import { linearWorkspaceTenantsProvider } from './infrastructure/persistence/linear-workspace-tenants.provider.js';
import type { LinearWorkspaceTenants } from './application/ports/linear-workspace-tenants.js';
import {
  LINEAR_ACCESS_TOKENS,
  LINEAR_AUTHORIZER,
  LINEAR_COMMENT_LINK_REPOSITORY,
  LINEAR_COMMENT_REFUSAL_REPOSITORY,
  LINEAR_COMMENT_TASKS,
  LINEAR_CONNECTION_ATTEMPTS,
  LINEAR_CONNECTION_DEPS,
  LINEAR_CONNECTION_REPOSITORY,
  LINEAR_DIRECTORY,
  LINEAR_ISSUE_STATE_CHANGES,
  LINEAR_ISSUE_STATE_TASKS,
  LINEAR_ISSUE_TASKS,
  LINEAR_ISSUES,
  LINEAR_LOOKUPS_DEPS,
  LINEAR_MESSAGE_EVENTS,
  LINEAR_PRODUCT_LINK_DEPS,
  LINEAR_PRODUCT_LINK_REPOSITORY,
  LINEAR_STATUS_EVENTS,
  LINEAR_TICKET_ACCESS,
  LINEAR_TICKET_ISSUE_REPOSITORY,
  LINEAR_TICKET_MOVED_EVENTS,
  LINEAR_TICKET_OPENED_EVENTS,
  LINEAR_MOVE_NOTICE_TASKS,
  LINEAR_WEBHOOK_DELIVERIES,
  LINEAR_WEBHOOK_GATE,
  LINEAR_WEBHOOK_TASKS,
  LINEAR_WORKSPACE_TENANTS,
} from './linear.tokens.js';

/** Registers the payload contract of every Linear event before the dispatcher starts (ADR-0021). */
@Injectable()
class LinearEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(linearEventSchemas)) this.schemas.register(type, schema);
  }
}

/** Registers the consumers of new tickets, new messages, status changes and moves, and the handlers of their tasks, before the dispatcher and the scheduler start. */
@Injectable()
class LinearHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(LINEAR_TICKET_OPENED_EVENTS) private readonly ticketOpened: LinearTicketOpenedHandler,
    @Inject(LINEAR_ISSUE_TASKS) private readonly issueTasks: LinearIssueTaskHandler,
    @Inject(LINEAR_MESSAGE_EVENTS) private readonly messageEvents: LinearMessageEventsHandler,
    @Inject(LINEAR_COMMENT_TASKS) private readonly commentTasks: LinearCommentTaskHandler,
    @Inject(LINEAR_WEBHOOK_TASKS) private readonly webhookTasks: LinearWebhookTaskHandler,
    @Inject(LINEAR_STATUS_EVENTS) private readonly statusEvents: LinearTicketStatusEventsHandler,
    @Inject(LINEAR_ISSUE_STATE_TASKS) private readonly issueStateTasks: LinearIssueStateTaskHandler,
    @Inject(LINEAR_TICKET_MOVED_EVENTS) private readonly ticketMoved: LinearTicketMovedHandler,
    @Inject(LINEAR_MOVE_NOTICE_TASKS) private readonly moveNoticeTasks: LinearMoveNoticeTaskHandler,
  ) {}

  onModuleInit(): void {
    this.events.register(this.ticketOpened);
    this.tasks.register(this.issueTasks);
    this.events.register(this.messageEvents);
    this.tasks.register(this.commentTasks);
    this.tasks.register(this.webhookTasks);
    this.events.register(this.statusEvents);
    this.tasks.register(this.issueStateTasks);
    this.events.register(this.ticketMoved);
    this.tasks.register(this.moveNoticeTasks);
  }
}

/**
 * The Linear integration (ADR-0124), its first part (§1): the organization connects one Linear workspace through OAuth, Tasuke being the client of the
 * installation's Linear app (`LINEAR_OAUTH_*`, `linear.config.ts`). Without the app the routes answer `LINEAR_NOT_CONFIGURED`. The tokens are sealed and
 * server-only; `LINEAR_ACCESS_TOKENS` hands a valid access token to the later sync tasks, `LINEAR_DIRECTORY` reads the workspace's teams, projects and
 * workflow states (§6), and `LINEAR_PRODUCT_LINK_REPOSITORY` holds each product's link (§1, §3, §4, §6). §2: each new ticket of a linked product gets its
 * issue through the scheduler (`linear.create-ticket-issue`), held in `LINEAR_TICKET_ISSUE_REPOSITORY`. §4: each new message of a ticket with an issue, of the
 * kinds its product sends, becomes one comment of the issue through the scheduler (`linear.post-ticket-comment`), paired in `LINEAR_COMMENT_LINK_REPOSITORY`.
 * §7: Linear's webhooks arrive at `POST /v1/integrations/linear/webhooks` (signed, `LINEAR_WEBHOOK_SECRET`), resolve their organization through
 * `LINEAR_WORKSPACE_TENANTS`, are kept once in `LINEAR_WEBHOOK_DELIVERIES` and processed by `linear.process-webhook`. §3: a comment created in Linear on a
 * ticket's issue enters the ticket through `ImportLinearComment` (the ticketing use cases, as the agent its author is), paired in
 * `LINEAR_COMMENT_LINK_REPOSITORY`; a refused one is kept, with Tasuke's notice, in `LINEAR_COMMENT_REFUSAL_REPOSITORY`. §8: a ticket moved to another product
 * ends the sync with its issue (`linear-ticket-moves`, the link DETACHED) and leaves it a last comment (`linear.post-move-notice`); the new ticket gets its own
 * issue as any new ticket.
 */
@Module({
  imports: [
    MongoModule,
    EventingModule,
    SchedulingModule,
    SharedModule,
    SecretSealingModule,
    ExternalCopiesModule,
    IdentityModule,
    ProductsModule,
    ContactsModule,
    TicketStoreModule,
    TicketingModule,
    TenancyModule,
    ConfigModule.forFeature(linearConfig),
    ConfigModule.forFeature(tenancyConfig),
  ],
  controllers: [LinearConnectionController, LinearLookupsController, LinearProductLinkController, LinearProductLinksController, LinearTicketIssueController, LinearWebhooksController],
  providers: [
    LinearEventRegistration,
    LinearHandlerRegistration,
    {
      provide: LINEAR_CONNECTION_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearConnectionRepository(new TenantScopedCollection(models.model<LinearConnectionDoc>('LinearConnection', LinearConnectionSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      provide: LINEAR_CONNECTION_ATTEMPTS,
      useFactory: (models: TenantModels, tenants: TenantContext) => new MongoLinearConnectionAttemptStore(new TenantScopedCollection(models.model<LinearConnectionAttemptDoc>('LinearConnectionAttempt', LinearConnectionAttemptSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    linearWorkspaceTenantsProvider, // ADR-0124 §7: over the directory connection, wired in its own file
    { provide: LINEAR_AUTHORIZER, useFactory: (config: ConfigType<typeof linearConfig>) => new LinearOAuthClient(config), inject: [linearConfig.KEY] },
    {
      provide: LINEAR_CONNECTION_DEPS,
      useFactory: (
        connections: LinearConnectionRepository,
        attempts: LinearConnectionAttemptStore,
        authorizer: LinearAuthorizer,
        sealer: SecretSealer,
        clock: Clock,
        contexts: DomainContextFactory,
        unitOfWork: UnitOfWork,
        workspaces: LinearWorkspaceTenants,
      ): LinearConnectionDeps => ({ connections, attempts, authorizer, sealer, secrets: new CryptoLinearSecrets(), clock, contexts, unitOfWork, logger: new NestAppLogger('LinearConnection'), workspaces }),
      inject: [LINEAR_CONNECTION_REPOSITORY, LINEAR_CONNECTION_ATTEMPTS, LINEAR_AUTHORIZER, SECRET_SEALER, CLOCK, DOMAIN_CONTEXT_FACTORY, UNIT_OF_WORK, LINEAR_WORKSPACE_TENANTS],
    },
    { provide: StartLinearConnection, useFactory: (deps: LinearConnectionDeps) => new StartLinearConnection(deps), inject: [LINEAR_CONNECTION_DEPS] },
    { provide: CompleteLinearConnection, useFactory: (deps: LinearConnectionDeps) => new CompleteLinearConnection(deps), inject: [LINEAR_CONNECTION_DEPS] },
    { provide: DisconnectLinear, useFactory: (deps: LinearConnectionDeps) => new DisconnectLinear(deps), inject: [LINEAR_CONNECTION_DEPS] },
    { provide: GetLinearConnection, useFactory: (deps: LinearConnectionDeps) => new GetLinearConnection(deps), inject: [LINEAR_CONNECTION_DEPS] },
    {
      provide: LINEAR_ACCESS_TOKENS,
      useFactory: (deps: LinearConnectionDeps) => new RefreshingLinearAccessTokens({ ...deps, logger: new NestAppLogger(RefreshingLinearAccessTokens.name) }),
      inject: [LINEAR_CONNECTION_DEPS],
    },
    { provide: LINEAR_DIRECTORY, useFactory: (config: ConfigType<typeof linearConfig>) => new LinearGraphqlDirectory(config), inject: [linearConfig.KEY] },
    {
      provide: LINEAR_LOOKUPS_DEPS,
      useFactory: (accessTokens: LinearAccessTokens, directory: LinearDirectory, clock: Clock): LinearLookupsDeps => ({ accessTokens, directory, clock }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_DIRECTORY, CLOCK],
    },
    { provide: ListLinearTeams, useFactory: (deps: LinearLookupsDeps) => new ListLinearTeams(deps), inject: [LINEAR_LOOKUPS_DEPS] },
    { provide: ListLinearProjects, useFactory: (deps: LinearLookupsDeps) => new ListLinearProjects(deps), inject: [LINEAR_LOOKUPS_DEPS] },
    { provide: ListLinearWorkflowStates, useFactory: (deps: LinearLookupsDeps) => new ListLinearWorkflowStates(deps), inject: [LINEAR_LOOKUPS_DEPS] },
    {
      provide: LINEAR_PRODUCT_LINK_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearProductLinkRepository(new TenantScopedCollection(models.model<LinearProductLinkDoc>('LinearProductLink', LinearProductLinkSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      provide: LINEAR_PRODUCT_LINK_DEPS,
      useFactory: (
        links: LinearProductLinkRepository,
        connections: LinearConnectionRepository,
        products: ProductRepository,
        catalogs: StatusCatalogRepository,
        accessTokens: LinearAccessTokens,
        directory: LinearDirectory,
        clock: Clock,
        contexts: DomainContextFactory,
        unitOfWork: UnitOfWork,
      ): LinearProductLinkDeps => ({ links, connections, catalog: new ProductsLinearCatalog(products, catalogs), accessTokens, directory, clock, contexts, unitOfWork }),
      inject: [LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_CONNECTION_REPOSITORY, PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, LINEAR_ACCESS_TOKENS, LINEAR_DIRECTORY, CLOCK, DOMAIN_CONTEXT_FACTORY, UNIT_OF_WORK],
    },
    { provide: GetLinearProductLink, useFactory: (deps: LinearProductLinkDeps) => new GetLinearProductLink(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
    { provide: ListLinearProductLinks, useFactory: (deps: LinearProductLinkDeps) => new ListLinearProductLinks(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
    { provide: ConfigureLinearProductLink, useFactory: (deps: LinearProductLinkDeps) => new ConfigureLinearProductLink(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
    { provide: UnlinkProductFromLinear, useFactory: (deps: LinearProductLinkDeps) => new UnlinkProductFromLinear(deps), inject: [LINEAR_PRODUCT_LINK_DEPS] },
    {
      provide: LINEAR_TICKET_ISSUE_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearTicketIssueRepository(new TenantScopedCollection(models.model<LinearTicketIssueDoc>('LinearTicketIssue', LinearTicketIssueSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    // ADR-0191 §7: the issues that say what a ticket says.
    externalCopyRegistration(
      'linear',
      (models: TenantModels, tenants: TenantContext, commentLinks: LinearCommentLinkRepository, messages: MessageRepository, tickets: TicketRepository, remove: RemoveLinearCopy) =>
        new LinearExternalCopies({ issues: new TenantScopedCollection(models.model<LinearTicketIssueDoc>('LinearTicketIssue', LinearTicketIssueSchema), tenants), commentLinks, messages, tickets, remove }),
      [TENANT_MODELS, TENANT_CONTEXT, LINEAR_COMMENT_LINK_REPOSITORY, MESSAGE_REPOSITORY, TICKET_REPOSITORY, RemoveLinearCopy],
    ),
    {
      provide: RemoveLinearCopy,
      useFactory: (
        accessTokens: LinearAccessTokens,
        ticketIssues: LinearTicketIssueRepository,
        commentLinks: LinearCommentLinkRepository,
        refusals: LinearCommentRefusalRepository,
        linear: LinearRemovals & LinearComments,
        clock: Clock,
      ) => new RemoveLinearCopy({ accessTokens, ticketIssues, commentLinks, refusals, removals: linear, comments: linear, clock }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_TICKET_ISSUE_REPOSITORY, LINEAR_COMMENT_LINK_REPOSITORY, LINEAR_COMMENT_REFUSAL_REPOSITORY, LINEAR_ISSUES, CLOCK],
    },
    { provide: LINEAR_ISSUES, useFactory: (config: ConfigType<typeof linearConfig>) => new LinearGraphqlIssues(config), inject: [linearConfig.KEY] },
    {
      provide: TicketingLinearTicketSource,
      useFactory: (tickets: TicketRepository, messages: MessageRepository, attachments: AttachmentRepository, contacts: ContactRepository, products: ProductRepository, agents: AgentDirectory) =>
        new TicketingLinearTicketSource({ tickets, messages, attachments, products, texts: new StoreTicketTexts({ tickets, contacts }), agents }),
      inject: [TICKET_REPOSITORY, MESSAGE_REPOSITORY, ATTACHMENT_REPOSITORY, CONTACT_REPOSITORY, PRODUCT_REPOSITORY, TICKET_AGENT_DIRECTORY],
    },
    {
      provide: ConfiguredLinearPanelLinks,
      useFactory: (tenantRepository: TenantRepository, config: ConfigType<typeof linearConfig>, tenancy: ConfigType<typeof tenancyConfig>) =>
        new ConfiguredLinearPanelLinks({ tenancy, panelUrl: config.panelUrl, tenants: tenantRepository }),
      inject: [TENANT_REPOSITORY, linearConfig.KEY, tenancyConfig.KEY],
    },
    {
      provide: OpenLinearIssue,
      useFactory: (
        accessTokens: LinearAccessTokens,
        links: LinearProductLinkRepository,
        ticketIssues: LinearTicketIssueRepository,
        issues: LinearIssues,
        tickets: TicketingLinearTicketSource,
        panel: LinearPanelLinks,
        clock: Clock,
        contexts: DomainContextFactory,
      ) => new OpenLinearIssue({ accessTokens, links, ticketIssues, issues, tickets, panel, clock, contexts, newIssueId: randomUUID, logger: new NestAppLogger(OpenLinearIssue.name) }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_TICKET_ISSUE_REPOSITORY, LINEAR_ISSUES, TicketingLinearTicketSource, ConfiguredLinearPanelLinks, CLOCK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: LINEAR_TICKET_OPENED_EVENTS,
      useFactory: (scheduler: Scheduler, links: LinearProductLinkRepository, connections: LinearConnectionRepository) => new LinearTicketOpenedHandler({ scheduler, links, connections }),
      inject: [SCHEDULER, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_CONNECTION_REPOSITORY],
    },
    { provide: LINEAR_TICKET_ACCESS, useFactory: (tickets: GetTicket) => new TicketingLinearTicketAccess(tickets), inject: [GetTicket] },
    {
      provide: RequestLinearIssue,
      useFactory: (access: LinearTicketAccess, open: OpenLinearIssue, ticketIssues: LinearTicketIssueRepository) =>
        new RequestLinearIssue({ access, open, ticketIssues, logger: new NestAppLogger(RequestLinearIssue.name) }),
      inject: [LINEAR_TICKET_ACCESS, OpenLinearIssue, LINEAR_TICKET_ISSUE_REPOSITORY],
    },
    {
      provide: GetLinearTicketIssue,
      useFactory: (access: LinearTicketAccess, ticketIssues: LinearTicketIssueRepository, links: LinearProductLinkRepository, connections: LinearConnectionRepository) =>
        new GetLinearTicketIssue({ access, ticketIssues, links, connections }),
      inject: [LINEAR_TICKET_ACCESS, LINEAR_TICKET_ISSUE_REPOSITORY, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_CONNECTION_REPOSITORY],
    },
    {
      provide: LINEAR_ISSUE_TASKS,
      useFactory: (open: OpenLinearIssue, clock: Clock) => new LinearIssueTaskHandler({ open, clock, logger: new NestAppLogger(LinearIssueTaskHandler.name) }),
      inject: [OpenLinearIssue, CLOCK],
    },
    {
      provide: LINEAR_COMMENT_LINK_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearCommentLinkRepository(new TenantScopedCollection(models.model<LinearCommentLinkDoc>('LinearCommentLink', LinearCommentLinkSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      provide: PostLinearComment,
      useFactory: (
        accessTokens: LinearAccessTokens,
        links: LinearProductLinkRepository,
        ticketIssues: LinearTicketIssueRepository,
        commentLinks: LinearCommentLinkRepository,
        messages: TicketingLinearTicketSource,
        panel: LinearPanelLinks,
        comments: LinearComments,
        lookup: ScheduledTaskLookup,
        clock: Clock,
        contexts: DomainContextFactory,
      ) =>
        new PostLinearComment({
          accessTokens,
          links,
          ticketIssues,
          commentLinks,
          messages,
          panel,
          comments,
          issueInProgress: (ticketId) => lookup.isHeld(linearIssueTaskKeyOf(ticketId)),
          clock,
          contexts,
          newCommentId: randomUUID,
          logger: new NestAppLogger(PostLinearComment.name),
        }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_TICKET_ISSUE_REPOSITORY, LINEAR_COMMENT_LINK_REPOSITORY, TicketingLinearTicketSource, ConfiguredLinearPanelLinks, LINEAR_ISSUES, SCHEDULED_TASK_LOOKUP, CLOCK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: LINEAR_COMMENT_REFUSAL_REPOSITORY,
      useFactory: (models: TenantModels, tenants: TenantContext, writer: AggregateWriter) =>
        new MongoLinearCommentRefusalRepository(new TenantScopedCollection(models.model<LinearCommentRefusalDoc>('LinearCommentRefusal', LinearCommentRefusalSchema), tenants), writer),
      inject: [TENANT_MODELS, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      // ADR-0124 §3: a comment of Linear enters its ticket through the ticketing use cases themselves (golden rule 1), as the agent its author is (golden rule 3).
      provide: ImportLinearComment,
      useFactory: (
        accessTokens: LinearAccessTokens,
        links: LinearProductLinkRepository,
        ticketIssues: LinearTicketIssueRepository,
        commentLinks: LinearCommentLinkRepository,
        refusals: LinearCommentRefusalRepository,
        graphql: LinearComments & LinearUsers,
        senders: InternalSenderDirectory,
        addInternalNote: AddInternalNote,
        replyToCustomer: ReplyToCustomer,
        unitOfWork: UnitOfWork,
        clock: Clock,
        contexts: DomainContextFactory,
      ) =>
        new ImportLinearComment({
          accessTokens,
          links,
          ticketIssues,
          commentLinks,
          refusals,
          users: graphql,
          agents: new IdentityLinearAgentDirectory(senders),
          tickets: new TicketingLinearTicketWriter({ addInternalNote, replyToCustomer }),
          comments: graphql,
          unitOfWork,
          clock,
          contexts,
          newCommentId: randomUUID,
          logger: new NestAppLogger(ImportLinearComment.name),
        }),
      inject: [
        LINEAR_ACCESS_TOKENS,
        LINEAR_PRODUCT_LINK_REPOSITORY,
        LINEAR_TICKET_ISSUE_REPOSITORY,
        LINEAR_COMMENT_LINK_REPOSITORY,
        LINEAR_COMMENT_REFUSAL_REPOSITORY,
        LINEAR_ISSUES,
        TICKET_INTERNAL_SENDER_DIRECTORY,
        AddInternalNote,
        ReplyToCustomer,
        UNIT_OF_WORK,
        CLOCK,
        DOMAIN_CONTEXT_FACTORY,
      ],
    },
    {
      provide: LINEAR_MESSAGE_EVENTS,
      useFactory: (scheduler: Scheduler, links: LinearProductLinkRepository, connections: LinearConnectionRepository) => new LinearMessageEventsHandler({ scheduler, links, connections }),
      inject: [SCHEDULER, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_CONNECTION_REPOSITORY],
    },
    {
      provide: LINEAR_WEBHOOK_DELIVERIES,
      useFactory: (models: TenantModels, tenants: TenantContext): LinearWebhookDeliveries =>
        new MongoLinearWebhookDeliveries(new TenantScopedCollection(models.model<LinearWebhookDeliveryDoc>(LINEAR_WEBHOOK_DELIVERY_MODEL, LinearWebhookDeliverySchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      provide: AcceptLinearWebhook,
      useFactory: (connections: LinearConnectionRepository, deliveries: LinearWebhookDeliveries, scheduler: Scheduler, unitOfWork: UnitOfWork, clock: Clock) =>
        new AcceptLinearWebhook({ connections, deliveries, scheduler, unitOfWork, clock, logger: new NestAppLogger('LinearWebhooks') }),
      inject: [LINEAR_CONNECTION_REPOSITORY, LINEAR_WEBHOOK_DELIVERIES, SCHEDULER, UNIT_OF_WORK, CLOCK],
    },
    {
      // ADR-0124 §7: public; the organization comes from the workspace, stamped on the request before anything of it is read.
      provide: LINEAR_WEBHOOK_GATE,
      useFactory: (config: ConfigType<typeof linearConfig>, clock: Clock, workspaces: LinearWorkspaceTenants, tenants: TenantContext, accept: AcceptLinearWebhook) =>
        new LinearWebhookGate({ secret: config.webhookSecret, clock, workspaces, enter: (tenantId) => tenants.set(tenantId), accept, logger: new NestAppLogger('LinearWebhooks') }),
      inject: [linearConfig.KEY, CLOCK, LINEAR_WORKSPACE_TENANTS, TENANT_CONTEXT, AcceptLinearWebhook],
    },
    {
      provide: LINEAR_ISSUE_STATE_CHANGES,
      useFactory: (models: TenantModels, tenants: TenantContext): LinearIssueStateChanges =>
        new MongoLinearIssueStateChanges(new TenantScopedCollection(models.model<LinearIssueStateChangeDoc>(LINEAR_ISSUE_STATE_CHANGE_MODEL, LinearIssueStateChangeSchema), tenants)),
      inject: [TENANT_MODELS, TENANT_CONTEXT],
    },
    {
      // ADR-0124 §6 with ADR-0126: a change of an issue's state moves its ticket through TransitionTicket only (golden rules 5, 6, 9), as the agent its
      // author is (golden rule 3) or as the integration's actor; a refusal leaves the integration's fixed note through AddInternalNote.
      provide: ApplyLinearIssueState,
      useFactory: (
        accessTokens: LinearAccessTokens,
        connections: LinearConnectionRepository,
        links: LinearProductLinkRepository,
        ticketIssues: LinearTicketIssueRepository,
        tickets: TicketRepository,
        changes: LinearIssueStateChanges,
        graphql: LinearComments & LinearUsers,
        senders: InternalSenderDirectory,
        transitionTicket: TransitionTicket,
        addInternalNote: AddInternalNote,
        unitOfWork: UnitOfWork,
        clock: Clock,
      ) =>
        new ApplyLinearIssueState({
          accessTokens,
          connections,
          links,
          ticketIssues,
          tickets: new TicketingLinearTicketStatuses(tickets),
          changes,
          users: graphql,
          agents: new IdentityLinearAgentDirectory(senders),
          transitions: new TicketingLinearTicketTransitions({ transitionTicket, addInternalNote }),
          comments: graphql,
          unitOfWork,
          clock,
          derivedId: linearDerivedIdOf,
        }),
      inject: [
        LINEAR_ACCESS_TOKENS,
        LINEAR_CONNECTION_REPOSITORY,
        LINEAR_PRODUCT_LINK_REPOSITORY,
        LINEAR_TICKET_ISSUE_REPOSITORY,
        TICKET_REPOSITORY,
        LINEAR_ISSUE_STATE_CHANGES,
        LINEAR_ISSUES,
        TICKET_INTERNAL_SENDER_DIRECTORY,
        TransitionTicket,
        AddInternalNote,
        UNIT_OF_WORK,
        CLOCK,
      ],
    },
    {
      // ADR-0124 §7: the work of each accepted delivery, by kind: the app's revocation, the issues' states (§6) and the comments (§3).
      provide: LINEAR_WEBHOOK_TASKS,
      useFactory: (
        deliveries: LinearWebhookDeliveries,
        connections: LinearConnectionRepository,
        contexts: DomainContextFactory,
        unitOfWork: UnitOfWork,
        clock: Clock,
        importComment: ImportLinearComment,
        applyState: ApplyLinearIssueState,
      ) => {
        const router = new LinearWebhookRouter([
          new LinearAppRevokedHandler({ connections, contexts, unitOfWork, logger: new NestAppLogger(LinearAppRevokedHandler.name) }),
          new LinearIssueChangeHandler({ applyState, logger: new NestAppLogger(LinearIssueChangeHandler.name) }),
          new LinearCommentChangeHandler({ importComment, logger: new NestAppLogger(LinearCommentChangeHandler.name) }),
        ]);
        return new LinearWebhookTaskHandler({ deliveries, router, clock, logger: new NestAppLogger(LinearWebhookTaskHandler.name) });
      },
      inject: [LINEAR_WEBHOOK_DELIVERIES, LINEAR_CONNECTION_REPOSITORY, DOMAIN_CONTEXT_FACTORY, UNIT_OF_WORK, CLOCK, ImportLinearComment, ApplyLinearIssueState],
    },
    {
      provide: LINEAR_STATUS_EVENTS,
      useFactory: (scheduler: Scheduler, links: LinearProductLinkRepository, connections: LinearConnectionRepository) => new LinearTicketStatusEventsHandler({ scheduler, links, connections }),
      inject: [SCHEDULER, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_CONNECTION_REPOSITORY],
    },
    {
      provide: LINEAR_ISSUE_STATE_TASKS,
      useFactory: (accessTokens: LinearAccessTokens, links: LinearProductLinkRepository, ticketIssues: LinearTicketIssueRepository, tickets: TicketRepository, states: LinearGraphqlIssues, clock: Clock) =>
        new LinearIssueStateTaskHandler({
          push: new PushLinearIssueState({ accessTokens, links, ticketIssues, tickets: new TicketingLinearTicketStatuses(tickets), states, clock }),
          clock,
          logger: new NestAppLogger(LinearIssueStateTaskHandler.name),
        }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_PRODUCT_LINK_REPOSITORY, LINEAR_TICKET_ISSUE_REPOSITORY, TICKET_REPOSITORY, LINEAR_ISSUES, CLOCK],
    },
    {
      provide: LINEAR_TICKET_MOVED_EVENTS,
      useFactory: (scheduler: Scheduler, ticketIssues: LinearTicketIssueRepository, contexts: DomainContextFactory, unitOfWork: UnitOfWork) =>
        new LinearTicketMovedHandler({ scheduler, detach: new DetachLinearIssue({ ticketIssues, contexts, unitOfWork }) }),
      inject: [SCHEDULER, LINEAR_TICKET_ISSUE_REPOSITORY, DOMAIN_CONTEXT_FACTORY, UNIT_OF_WORK],
    },
    {
      provide: LINEAR_MOVE_NOTICE_TASKS,
      useFactory: (accessTokens: LinearAccessTokens, ticketIssues: LinearTicketIssueRepository, comments: LinearGraphqlIssues, clock: Clock) =>
        new LinearMoveNoticeTaskHandler({
          notice: new PostLinearMoveNotice({ accessTokens, ticketIssues, comments, clock, derivedId: linearDerivedIdOf }),
          clock,
          logger: new NestAppLogger(LinearMoveNoticeTaskHandler.name),
        }),
      inject: [LINEAR_ACCESS_TOKENS, LINEAR_TICKET_ISSUE_REPOSITORY, LINEAR_ISSUES, CLOCK],
    },
    {
      provide: LINEAR_COMMENT_TASKS,
      useFactory: (post: PostLinearComment, clock: Clock) => new LinearCommentTaskHandler({ post, clock, logger: new NestAppLogger(LinearCommentTaskHandler.name) }),
      inject: [PostLinearComment, CLOCK],
    },
  ],
  exports: [LINEAR_ACCESS_TOKENS, LINEAR_DIRECTORY, LINEAR_PRODUCT_LINK_REPOSITORY, RequestLinearIssue],
})
export class LinearModule {}
