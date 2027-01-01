import { Inject, Injectable, Module } from '@nestjs/common';
import { ErasureRegisterModule } from '../../../privacy/erasure-register.module.js';
import { ERASURE_REGISTER } from '../../../privacy/privacy.tokens.js';
import { ProductErasureModule, productEraserRegistration } from '../../../products/product-erasure.module.js';
import { ZendeskImportProductEraser } from './zendesk-import-product-eraser.js';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { Model } from 'mongoose';
import type { ContactDirectory } from '../../application/ports/contact.directory.js';
import { TICKET_CONTACT_DIRECTORY } from '../../../contacts/contacts.tokens.js';
import { ContactsModule } from '../../../contacts/contacts.module.js';
import type { SupportMailboxRepository } from '../../../email/domain/support-mailbox.repository.js';
import { EmailModule } from '../../../email/email.module.js';
import { SUPPORT_MAILBOX_REPOSITORY } from '../../../email/email.tokens.js';
import { SupportMailboxImportDirectory } from '../../../email/infrastructure/support-mailbox-import.directory.js';
import { AgentStoreModule } from '../../../identity/agent-store.module.js';
import { AGENT_MODEL } from '../../../identity/identity.tokens.js';
import { IdentityImportAgentDirectory } from '../../../identity/infrastructure/import-agent.directory.js';
import type { AgentDoc } from '../../../identity/infrastructure/persistence/agent.schema.js';
import type { TeamRepository } from '../../../products/domain/team.repository.js';
import { ProductsImportTeamDirectory } from '../../../products/infrastructure/ticketing-directories.js';
import { ProductsModule } from '../../../products/products.module.js';
import { STATUS_CATALOG_REPOSITORY, TEAM_READER, TEAM_REPOSITORY, TICKET_INTAKE_DIRECTORY, TICKET_STATUS_DIRECTORY, TICKET_TEAM_DIRECTORY, TICKET_TRIAGE_DIRECTORY } from '../../../products/products.tokens.js';
import type { TeamReader } from '../../../products/application/ports/team.reader.js';
import type { StatusCatalogRepository } from '../../../products/domain/status-catalog.repository.js';
import type { TriageDirectory } from '../../application/ports/triage.directory.js';
import { ConfiguredZendeskImportTargets } from './zendesk-import-targets.directory.js';
import type { ScheduledTaskLookup, Scheduler } from '../../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { EventingModule } from '../../../shared/infrastructure/eventing.module.js';
import { AGGREGATE_WRITER } from '../../../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantModels } from '../../../shared/infrastructure/persistence/tenant-models.js';
import type { ScheduledTaskHandlerRegistry } from '../../../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../../../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../../../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { SchedulingModule } from '../../../shared/infrastructure/scheduling/scheduling.module.js';
import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import { SecretSealingModule } from '../../../shared/infrastructure/secrets/secret-sealing.module.js';
import { SECRET_SEALER } from '../../../shared/infrastructure/secrets/secrets.tokens.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULED_TASK_LOOKUP, SCHEDULER } from '../../../shared/infrastructure/scheduling/scheduling.tokens.js';
import { TENANT_CONTEXT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { SharedModule } from '../../../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../../../shared/shared.tokens.js';
import type { TenantRepository } from '../../../tenancy/domain/tenant.repository.js';
import { TenancyModule } from '../../../tenancy/tenancy.module.js';
import { TENANT_REPOSITORY } from '../../../tenancy/tenancy.tokens.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import type { EmailConversationRepository } from '../../domain/email-conversation.repository.js';
import type { MessageRepository } from '../../domain/message.repository.js';
import type { TicketRepository } from '../../domain/ticket.repository.js';
import { ImportHistoricalTicket } from '../../application/import-historical-ticket.js';
import type { AttachmentRepository } from '../../domain/attachment.repository.js';
import type { AttachmentStore } from '../../application/ports/attachment.store.js';
import type { ErasedRecords } from '../../application/ports/erased-records.js';
import type { ImportAttachmentSource } from '../../application/ports/import-attachment.source.js';
import type { MalwareScanner } from '../../application/ports/malware.scanner.js';
import type { OpenEscalationsReader } from '../../application/ports/open-escalations.reader.js';
import type { ProductIntakeDirectory } from '../../application/ports/product-intake.directory.js';
import type { StatusDirectory } from '../../application/ports/status.directory.js';
import type { TeamDirectory } from '../../application/ports/team.directory.js';
import type { TicketNumberSequence } from '../../application/ports/ticket-number-sequence.js';
import { TicketStoreModule } from '../../ticket-store.module.js';
import { TicketingModule } from '../../ticketing.module.js';
import {
  TICKET_MODEL,
  ATTACHMENT_REPOSITORY,
  ATTACHMENT_STORE,
  EMAIL_CONVERSATION_REPOSITORY,
  MALWARE_SCANNER,
  MESSAGE_REPOSITORY,
  OPEN_ESCALATIONS_READER,
  TICKET_NUMBER_SEQUENCE,
  TICKET_REPOSITORY,
  ZENDESK_ACCOUNT,
  ZENDESK_FETCH,
  ZENDESK_IMPORT_CONNECTION_MODEL,
  ZENDESK_IMPORT_CONNECTION_REPOSITORY,
  ZENDESK_IMPORT_ITEM_MODEL,
  ZENDESK_IMPORT_ITEM_REPOSITORY,
  ZENDESK_IMPORT_RUN_MODEL,
  ZENDESK_IMPORT_RUN_REPOSITORY,
  ZENDESK_IMPORT_SERVICES,
  ZENDESK_IMPORT_ITEM_READER,
  ZENDESK_IMPORT_RUN_READER,
  ZENDESK_IMPORT_SETUP_MODEL,
  ZENDESK_IMPORT_SETUP_REPOSITORY,
  ZENDESK_RUN_CONNECTIONS,
} from '../../ticketing.tokens.js';
import {
  FinishZendeskImport,
  GetCurrentZendeskImportRun,
  GetZendeskImportRun,
  ListZendeskImportItems,
  ListZendeskImportRuns,
  OpenZendeskImportReport,
  RequestZendeskImportRunCancel,
  StartZendeskImportRun,
} from '../../application/zendesk-import-runs.js';
import type { ZendeskImportRunsDeps } from '../../application/zendesk-import-runs.js';
import type { ZendeskImportRunReader } from '../../application/ports/zendesk-import-run.reader.js';
import { ExportZendeskImportSetup, GetZendeskImportSetup, GetZendeskImportTargets, SaveZendeskImportSetup } from '../../application/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../../domain/zendesk-import-setup.repository.js';
import { MongoZendeskImportSetupRepository } from '../persistence/mongo-zendesk-import-setup.repository.js';
import { ZendeskImportSetupSchema } from '../persistence/zendesk-import-setup.schema.js';
import type { ZendeskImportSetupDoc } from '../persistence/zendesk-import-setup.schema.js';
import type { ZendeskImportItemCleanup, ZendeskImportItemReader, ZendeskImportItemRepository } from '../../application/ports/zendesk-import-item.repository.js';
import { CleanUpZendeskImportItems, SweepZendeskImportRuns } from '../../application/zendesk-import-housekeeping.js';
import { ZendeskImportCleanupTaskHandler, ZendeskImportSweepTaskHandler } from './zendesk-import-housekeeping.task-handlers.js';
import { QueueZendeskImportRun } from '../../application/queue-zendesk-import-run.js';
import type { ZendeskAccount } from '../../application/ports/zendesk-account.js';
import { ConnectZendesk, DisconnectZendesk, GetZendeskCatalog, GetZendeskConnection, TestZendeskConnection } from '../../application/zendesk-import-connection.js';
import type { ZendeskImportConnectionDeps } from '../../application/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../../domain/zendesk-import-connection.repository.js';
import { MongoZendeskImportConnectionRepository } from '../persistence/mongo-zendesk-import-connection.repository.js';
import { ZendeskImportConnectionSchema } from '../persistence/zendesk-import-connection.schema.js';
import type { ZendeskImportConnectionDoc } from '../persistence/zendesk-import-connection.schema.js';
import { ZendeskClientAccount } from './zendesk/zendesk-account.js';
import type { ZendeskImportRun } from '../../domain/zendesk-import-run.js';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ZendeskImportRunRepository } from '../../domain/zendesk-import-run.repository.js';
import { MongoZendeskImportItemRepository } from '../persistence/mongo-zendesk-import-item.repository.js';
import { MongoZendeskImportRunRepository } from '../persistence/mongo-zendesk-import-run.repository.js';
import { ZendeskImportItemSchema } from '../persistence/zendesk-import-item.schema.js';
import type { ZendeskImportItemDoc } from '../persistence/zendesk-import-item.schema.js';
import { ZendeskImportRunSchema } from '../persistence/zendesk-import-run.schema.js';
import type { ZendeskImportRunDoc } from '../persistence/zendesk-import-run.schema.js';
import { ZendeskImportRunBatch } from './zendesk-import-run.batch.js';
import type { HistoricalTicketImporter } from './zendesk-import-run.batch.js';
import { ZendeskImportRunTaskHandler } from './zendesk-import-run.task-handler.js';
import { fixedZendeskRunConnections, StoredZendeskRunConnections } from './zendesk-run-connections.js';
import { zendeskMappingShape } from './zendesk/zendesk-mapping.js';
import type { ZendeskRunConnection, ZendeskRunConnections } from './zendesk-run-connections.js';
import { attachmentsConfig } from '../attachments/attachments.config.js';
import type { AttachmentsConfig } from '../attachments/attachments.config.js';
import { ResyncImportedTicket } from '../../application/resync-imported-ticket.js';
import type { ImportedTicketReader } from '../../application/ports/imported-ticket.reader.js';
import { MongoExpiredTickets } from '../persistence/mongo-expired-tickets.js';
import { MongoImportedTicketReader } from '../persistence/mongo-imported-ticket.reader.js';
import type { TicketDoc } from '../persistence/ticket.schema.js';
import type { ZendeskResyncer } from './zendesk-resync.js';

/** The engine of one run the `import zendesk` command drives in the foreground: the connection it was given, and where its log lines go. */
export interface ZendeskForegroundRun {
  readonly connection: ZendeskRunConnection;
  readonly logger: AppLogger;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** What the `import zendesk` command needs from the application (ADR-0078 §1, ADR-0079 §4): the organization, its tenant and the engine of the runs. */
export interface ZendeskImportServices {
  readonly clock: Clock;
  /** `ImportHistoricalTicket` with the source of this run's files (built per run: the source holds the run's credentials and the files it saw). */
  importerFor(attachments: ImportAttachmentSource): HistoricalTicketImporter;
  /** The organization by its id or its slug; `undefined` when there is none. */
  organizationOf(idOrSlug: string): Promise<TenantId | undefined>;
  /** Runs `work` inside the organization's tenant: every store the use case reaches is scoped to it (ADR-0030). */
  inOrganization<T>(tenantId: TenantId, work: () => Promise<T>): Promise<T>;
  /** Queues the run (one active per organization); it schedules no batch. */
  readonly queueRun: Pick<QueueZendeskImportRun, 'execute'>;
  /** The batches of a run with the command's connection instead of the organization's, logging to the command's output. */
  engineFor(run: ZendeskForegroundRun): Pick<ZendeskImportRunBatch, 'advance' | 'giveUp' | 'requestCancel'>;
  findRun(runId: string): Promise<Option<ZendeskImportRun>>;
  /** The items of a run, a page at a time (the report). */
  readonly items: ZendeskImportItemReader;
  /** ADR-0106: `ResyncImportedTicket` with the source of this command's files (built per command: the source holds its credentials and the files it saw). */
  resyncerFor(attachments: ImportAttachmentSource): ZendeskResyncer;
  /** ADR-0106 §1-§2: the organization's imported tickets a re-sync may take, a page at a time. */
  readonly importedTickets: ImportedTicketReader;
}

const CONNECTION_USE_CASES = [ConnectZendesk, GetZendeskConnection, TestZendeskConnection, DisconnectZendesk, GetZendeskCatalog] as const;
const SETUP_USE_CASES = [GetZendeskImportSetup, SaveZendeskImportSetup, ExportZendeskImportSetup, GetZendeskImportTargets] as const;
const RUN_USE_CASES = [StartZendeskImportRun, GetCurrentZendeskImportRun, GetZendeskImportRun, ListZendeskImportRuns, RequestZendeskImportRunCancel, ListZendeskImportItems, OpenZendeskImportReport, FinishZendeskImport] as const;

/** The use cases of the runs of the import and of its end (ADR-0079 §4-7), built over the same dependencies. */
function runUseCases() {
  const inject = [
    ZENDESK_IMPORT_RUN_REPOSITORY, ZENDESK_IMPORT_RUN_READER, ZENDESK_IMPORT_ITEM_READER, ZENDESK_IMPORT_SETUP_REPOSITORY, ZENDESK_IMPORT_CONNECTION_REPOSITORY, SCHEDULER,
    TICKET_INTAKE_DIRECTORY, TEAM_REPOSITORY, SUPPORT_MAILBOX_REPOSITORY, TICKET_STATUS_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY,
  ];
  const depsOf = (
    runs: ZendeskImportRunRepository,
    runReader: ZendeskImportRunReader,
    items: ZendeskImportItemReader,
    setups: ZendeskImportSetupRepository,
    connections: ZendeskImportConnectionRepository,
    scheduler: Scheduler,
    products: ProductIntakeDirectory,
    teamRepository: TeamRepository,
    mailboxRepository: SupportMailboxRepository,
    statuses: StatusDirectory,
    unitOfWork: UnitOfWork,
    contexts: DomainContextFactory,
  ): ZendeskImportRunsDeps => ({
    runs,
    runReader,
    items,
    setups,
    connections,
    scheduler,
    products,
    teams: new ProductsImportTeamDirectory(teamRepository),
    mailboxes: new SupportMailboxImportDirectory(mailboxRepository),
    statuses,
    unitOfWork,
    contexts,
  });
  return RUN_USE_CASES.map((UseCase) => ({ provide: UseCase, useFactory: (...deps: Parameters<typeof depsOf>) => new UseCase(depsOf(...deps)), inject }));
}

/** The use cases of the setup of the import (ADR-0079 §3), with the questions they ask the other contexts about what a mapping names. */
function setupUseCases() {
  return [
    { provide: GetZendeskImportSetup, useFactory: (setups: ZendeskImportSetupRepository) => new GetZendeskImportSetup(setups), inject: [ZENDESK_IMPORT_SETUP_REPOSITORY] },
    { provide: ExportZendeskImportSetup, useFactory: (setups: ZendeskImportSetupRepository) => new ExportZendeskImportSetup(setups), inject: [ZENDESK_IMPORT_SETUP_REPOSITORY] },
    {
      provide: GetZendeskImportTargets,
      // The teams are read through the products context's own reader, not its read use cases: their policy (ADR-0038) is exactly what the organization
      // administrator must not need here.
      useFactory: (products: TriageDirectory, teams: TeamReader, catalogs: StatusCatalogRepository, mailboxes: SupportMailboxRepository) =>
        new GetZendeskImportTargets(new ConfiguredZendeskImportTargets({ products, teams, catalogs, mailboxes })),
      inject: [TICKET_TRIAGE_DIRECTORY, TEAM_READER, STATUS_CATALOG_REPOSITORY, SUPPORT_MAILBOX_REPOSITORY],
    },
    {
      provide: SaveZendeskImportSetup,
      useFactory: (
        setups: ZendeskImportSetupRepository,
        connections: ZendeskImportConnectionRepository,
        products: ProductIntakeDirectory,
        teamRepository: TeamRepository,
        mailboxRepository: SupportMailboxRepository,
        statuses: StatusDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
      ) =>
        new SaveZendeskImportSetup({
          setups,
          connections,
          products,
          teams: new ProductsImportTeamDirectory(teamRepository),
          mailboxes: new SupportMailboxImportDirectory(mailboxRepository),
          statuses,
          mappingShape: zendeskMappingShape,
          unitOfWork,
          contexts,
        }),
      inject: [ZENDESK_IMPORT_SETUP_REPOSITORY, ZENDESK_IMPORT_CONNECTION_REPOSITORY, TICKET_INTAKE_DIRECTORY, TEAM_REPOSITORY, SUPPORT_MAILBOX_REPOSITORY, TICKET_STATUS_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
  ];
}

/** The use cases of the organization's Zendesk connection (ADR-0079 §2-3), built over the same dependencies. */
function connectionUseCases() {
  const inject = [ZENDESK_IMPORT_CONNECTION_REPOSITORY, ZENDESK_ACCOUNT, SECRET_SEALER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY];
  const depsOf = (connections: ZendeskImportConnectionRepository, account: ZendeskAccount, sealer: SecretSealer, unitOfWork: UnitOfWork, contexts: DomainContextFactory): ZendeskImportConnectionDeps => ({
    connections,
    account,
    sealer,
    unitOfWork,
    contexts,
  });
  return [
    { provide: ConnectZendesk, useFactory: (...deps: Parameters<typeof depsOf>) => new ConnectZendesk(depsOf(...deps)), inject },
    { provide: GetZendeskConnection, useFactory: (connections: ZendeskImportConnectionRepository) => new GetZendeskConnection(connections), inject: [ZENDESK_IMPORT_CONNECTION_REPOSITORY] },
    { provide: TestZendeskConnection, useFactory: (...deps: Parameters<typeof depsOf>) => new TestZendeskConnection(depsOf(...deps)), inject },
    { provide: DisconnectZendesk, useFactory: (...deps: Parameters<typeof depsOf>) => new DisconnectZendesk(depsOf(...deps)), inject },
    { provide: GetZendeskCatalog, useFactory: (...deps: Parameters<typeof depsOf>) => new GetZendeskCatalog(depsOf(...deps)), inject },
  ];
}

/** Registers the batches of the Zendesk import runs (ADR-0079 §4), the sweep of abandoned runs and the cleanup of old items (§7) before the runner starts. */
@Injectable()
class ZendeskImportRunRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(ZendeskImportRunBatch) private readonly batch: ZendeskImportRunBatch,
    @Inject(ZENDESK_IMPORT_RUN_REPOSITORY) private readonly runs: ZendeskImportRunRepository & ZendeskImportRunReader,
    @Inject(ZENDESK_IMPORT_ITEM_REPOSITORY) private readonly items: ZendeskImportItemCleanup,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    @Inject(SCHEDULED_TASK_LOOKUP) private readonly scheduledTasks: ScheduledTaskLookup,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
    @Inject(DOMAIN_CONTEXT_FACTORY) private readonly contexts: DomainContextFactory,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new ZendeskImportRunTaskHandler(this.batch));
    const logger = new NestAppLogger(SweepZendeskImportRuns.name);
    this.tasks.register(new ZendeskImportSweepTaskHandler(new SweepZendeskImportRuns({ runs: this.runs, scheduler: this.scheduler, tasks: this.scheduledTasks, unitOfWork: this.unitOfWork, contexts: this.contexts, logger })));
    this.tasks.register(new ZendeskImportCleanupTaskHandler(new CleanUpZendeskImportItems({ runReader: this.runs, items: this.items, clock: this.clock }), this.clock));
  }
}

/**
 * The application side of `import zendesk` (ADR-0078, ADR-0079 §4): `ImportHistoricalTicket` wired as the API wires its siblings, with the import's own adapters in the
 * contexts that answer them (the agent by address in identity, the team of a product in products, the connected mailbox in e-mail). A module of its own
 * because e-mail imports ticketing: wiring the mailbox question inside `TicketingModule` would be a cycle. It also holds the batched engine of the runs
 * (ADR-0079 §4): their repositories, the connection of each organization and the handler of `ticketing.zendesk-import-run`.
 */
@Module({
  imports: [MongoModule, SharedModule, EventingModule, SchedulingModule, SecretSealingModule, TenancyModule, AgentStoreModule, ProductsModule, ProductErasureModule, ContactsModule, TicketStoreModule, TicketingModule, ErasureRegisterModule, EmailModule, ConfigModule.forFeature(attachmentsConfig)],
  providers: [
    // ADR-0115 §3: the import setup forgets the brands mapped to a deleted product.
    productEraserRegistration('ticketing.zendesk-import', (tenants: TenantContext, setups: Model<ZendeskImportSetupDoc>) => new ZendeskImportProductEraser(new TenantScopedCollection(setups, tenants)), [TENANT_CONTEXT, ZENDESK_IMPORT_SETUP_MODEL]),
    { provide: ZENDESK_IMPORT_RUN_MODEL, useFactory: (models: TenantModels) => models.model<ZendeskImportRunDoc>('ZendeskImportRun', ZendeskImportRunSchema), inject: [TENANT_MODELS] },
    { provide: ZENDESK_IMPORT_ITEM_MODEL, useFactory: (models: TenantModels) => models.model<ZendeskImportItemDoc>('ZendeskImportItem', ZendeskImportItemSchema), inject: [TENANT_MODELS] },
    {
      provide: ZENDESK_IMPORT_RUN_REPOSITORY,
      useFactory: (model: Model<ZendeskImportRunDoc>, tenantContext: TenantContext, writer: AggregateWriter): ZendeskImportRunRepository =>
        new MongoZendeskImportRunRepository(new TenantScopedCollection(model, tenantContext), writer),
      inject: [ZENDESK_IMPORT_RUN_MODEL, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    {
      provide: ZENDESK_IMPORT_ITEM_REPOSITORY,
      useFactory: (model: Model<ZendeskImportItemDoc>, tenantContext: TenantContext): ZendeskImportItemRepository => new MongoZendeskImportItemRepository(new TenantScopedCollection(model, tenantContext)),
      inject: [ZENDESK_IMPORT_ITEM_MODEL, TENANT_CONTEXT],
    },
    { provide: ZENDESK_IMPORT_RUN_READER, useExisting: ZENDESK_IMPORT_RUN_REPOSITORY },
    { provide: ZENDESK_IMPORT_ITEM_READER, useExisting: ZENDESK_IMPORT_ITEM_REPOSITORY },
    {
      provide: ZENDESK_IMPORT_CONNECTION_MODEL,
      useFactory: (models: TenantModels) => models.model<ZendeskImportConnectionDoc>('ZendeskImportConnection', ZendeskImportConnectionSchema),
      inject: [TENANT_MODELS],
    },
    {
      provide: ZENDESK_IMPORT_CONNECTION_REPOSITORY,
      useFactory: (model: Model<ZendeskImportConnectionDoc>, tenantContext: TenantContext, writer: AggregateWriter): ZendeskImportConnectionRepository =>
        new MongoZendeskImportConnectionRepository(new TenantScopedCollection(model, tenantContext), writer),
      inject: [ZENDESK_IMPORT_CONNECTION_MODEL, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    { provide: ZENDESK_FETCH, useValue: fetch },
    { provide: ZENDESK_ACCOUNT, useFactory: (clock: Clock, fetchImpl: typeof fetch): ZendeskAccount => new ZendeskClientAccount({ clock, fetchImpl }), inject: [CLOCK, ZENDESK_FETCH] },
    ...connectionUseCases(),
    { provide: ZENDESK_IMPORT_SETUP_MODEL, useFactory: (models: TenantModels) => models.model<ZendeskImportSetupDoc>('ZendeskImportSetup', ZendeskImportSetupSchema), inject: [TENANT_MODELS] },
    {
      provide: ZENDESK_IMPORT_SETUP_REPOSITORY,
      useFactory: (model: Model<ZendeskImportSetupDoc>, tenantContext: TenantContext, writer: AggregateWriter): ZendeskImportSetupRepository =>
        new MongoZendeskImportSetupRepository(new TenantScopedCollection(model, tenantContext), writer),
      inject: [ZENDESK_IMPORT_SETUP_MODEL, TENANT_CONTEXT, AGGREGATE_WRITER],
    },
    ...setupUseCases(),
    ...runUseCases(),
    // ADR-0079 §2, §3: the organization's sealed connection and the mapping of its setup.
    {
      provide: ZENDESK_RUN_CONNECTIONS,
      useFactory: (connections: ZendeskImportConnectionRepository, setups: ZendeskImportSetupRepository, sealer: SecretSealer): ZendeskRunConnections => new StoredZendeskRunConnections(connections, setups, sealer, new NestAppLogger(StoredZendeskRunConnections.name)),
      inject: [ZENDESK_IMPORT_CONNECTION_REPOSITORY, ZENDESK_IMPORT_SETUP_REPOSITORY, SECRET_SEALER],
    },
    {
      provide: ZendeskImportRunBatch,
      useFactory: (
        runs: ZendeskImportRunRepository,
        items: ZendeskImportItemRepository,
        connections: ZendeskRunConnections,
        services: ZendeskImportServices,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        clock: Clock,
        fetchImpl: typeof fetch,
      ) => new ZendeskImportRunBatch({ runs, items, connections, importerFor: (source) => services.importerFor(source), unitOfWork, contexts, clock, logger: new NestAppLogger(ZendeskImportRunBatch.name), fetchImpl }),
      inject: [ZENDESK_IMPORT_RUN_REPOSITORY, ZENDESK_IMPORT_ITEM_REPOSITORY, ZENDESK_RUN_CONNECTIONS, ZENDESK_IMPORT_SERVICES, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CLOCK, ZENDESK_FETCH],
    },
    ZendeskImportRunRegistration,
    {
      provide: ZENDESK_IMPORT_SERVICES,
      useFactory: (
        tickets: TicketRepository,
        messages: MessageRepository,
        numbers: TicketNumberSequence,
        intake: ProductIntakeDirectory,
        teamRepository: TeamRepository,
        teams: TeamDirectory,
        statuses: StatusDirectory,
        contacts: ContactDirectory,
        agentModel: Model<AgentDoc>,
        mailboxRepository: SupportMailboxRepository,
        conversations: EmailConversationRepository,
        attachments: AttachmentRepository,
        store: AttachmentStore,
        scanner: MalwareScanner,
        scheduler: Scheduler,
        config: AttachmentsConfig,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        tenantContext: TenantContext,
        tenants: TenantRepository,
        clock: Clock,
        escalations: OpenEscalationsReader,
        runs: ZendeskImportRunRepository,
        items: ZendeskImportItemRepository,
        itemModel: Model<ZendeskImportItemDoc>,
        ticketModel: Model<TicketDoc>,
        erased: ErasedRecords,
      ): ZendeskImportServices => {
        const agents = new IdentityImportAgentDirectory(new TenantScopedCollection(agentModel, tenantContext));
        const productTeams = new ProductsImportTeamDirectory(teamRepository);
        const mailboxes = new SupportMailboxImportDirectory(mailboxRepository);
        const files = { attachments, store, scanner, scheduler, limits: config.limits, allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes] };
        const expired = new MongoExpiredTickets(new TenantScopedCollection(ticketModel, tenantContext));
        // One erased because somebody asked for it is in the register (ADR-0191 §8); one erased by its period says it itself.
        const erasedHere = { hasImport: async (externalId: string) => (await erased.hasImport(externalId)) || (await expired.hasImport(externalId)) };
        const importerFor = (source: ImportAttachmentSource): HistoricalTicketImporter =>
          new ImportHistoricalTicket(tickets, messages, numbers, intake, productTeams, teams, statuses, contacts, agents, mailboxes, conversations, files, source, escalations, unitOfWork, contexts, new NestAppLogger(ImportHistoricalTicket.name), erasedHere);
        return {
          clock,
          importerFor,
          queueRun: new QueueZendeskImportRun(runs, scheduler, unitOfWork, contexts),
          engineFor: ({ connection, logger, fetchImpl, sleep }) =>
            new ZendeskImportRunBatch({
              runs,
              items,
              connections: fixedZendeskRunConnections(connection),
              importerFor,
              unitOfWork,
              contexts,
              clock,
              logger,
              ...(fetchImpl === undefined ? {} : { fetchImpl }),
              ...(sleep === undefined ? {} : { sleep }),
            }),
          findRun: (runId) => runs.findById(runId),
          items: new MongoZendeskImportItemRepository(new TenantScopedCollection(itemModel, tenantContext)),
          organizationOf: async (idOrSlug) => {
            const id = canonicalUuid(idOrSlug);
            const found = id === undefined ? await tenants.findBySlug(idOrSlug.trim().toLowerCase()) : await tenants.findById(TenantId(id));
            return found.isSome() ? found.unwrap().id : undefined;
          },
          inOrganization: (tenantId, work) => tenantContext.run(tenantId, work),
          resyncerFor: (source) => new ResyncImportedTicket({ tickets, messages, files, attachmentSource: source, unitOfWork, contexts }),
          importedTickets: new MongoImportedTicketReader(new TenantScopedCollection(ticketModel, tenantContext)),
        };
      },
      inject: [
        TICKET_REPOSITORY, MESSAGE_REPOSITORY, TICKET_NUMBER_SEQUENCE, TICKET_INTAKE_DIRECTORY, TEAM_REPOSITORY, TICKET_TEAM_DIRECTORY, TICKET_STATUS_DIRECTORY, TICKET_CONTACT_DIRECTORY, AGENT_MODEL,
        SUPPORT_MAILBOX_REPOSITORY, EMAIL_CONVERSATION_REPOSITORY, ATTACHMENT_REPOSITORY, ATTACHMENT_STORE, MALWARE_SCANNER, SCHEDULER, attachmentsConfig.KEY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY,
        TENANT_CONTEXT, TENANT_REPOSITORY, CLOCK, OPEN_ESCALATIONS_READER, ZENDESK_IMPORT_RUN_REPOSITORY, ZENDESK_IMPORT_ITEM_REPOSITORY, ZENDESK_IMPORT_ITEM_MODEL,
        TICKET_MODEL, ERASURE_REGISTER,
      ],
    },
  ],
  exports: [ZENDESK_IMPORT_SERVICES, ZENDESK_IMPORT_RUN_REPOSITORY, ZENDESK_IMPORT_ITEM_REPOSITORY, ZENDESK_IMPORT_CONNECTION_REPOSITORY, ZENDESK_IMPORT_SETUP_REPOSITORY, ZendeskImportRunBatch, ...CONNECTION_USE_CASES, ...SETUP_USE_CASES, ...RUN_USE_CASES],
})
export class ZendeskImportModule {}
