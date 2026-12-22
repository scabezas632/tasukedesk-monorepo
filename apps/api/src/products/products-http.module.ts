import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import type { MalwareScanner } from '../ticketing/application/ports/malware.scanner.js';
import type { AttachmentStore } from '../ticketing/application/ports/attachment.store.js';
import { INLINE_ATTACHMENT_TYPES } from '../ticketing/domain/attachment-type.js';
import { attachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import type { AttachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { TicketingCannedResponseFiles } from '../ticketing/infrastructure/canned-response-files.js';
import { AttachmentUploadInterceptor } from '../ticketing/infrastructure/http/attachment-upload.interceptor.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { ATTACHMENT_RETENTION_READER, ATTACHMENT_STORE, MALWARE_SCANNER } from '../ticketing/ticketing.tokens.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { COMPANY_REPOSITORY } from '../contacts/contacts.tokens.js';
import type { CompanyRepository } from '../contacts/domain/company.repository.js';
import { IdentityModule } from '../identity/identity.module.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import { NOOP_METRICS } from '../shared/application/metrics.js';
import type { Metrics } from '../shared/application/metrics.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { METRICS } from '../shared/infrastructure/metrics/metrics.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { ProductErasureModule, productEraserRegistration } from './product-erasure.module.js';
import { ProductsProductEraser } from './infrastructure/persistence/products-product-eraser.js';
import type { ProductsOwnCollections } from './infrastructure/persistence/products-product-eraser.js';
import type { WidgetLogoStore } from './application/ports/widget-logos.js';
import { PRODUCTS_OWN_COLLECTIONS, WIDGET_LOGO_STORE } from './products.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SharedModule } from '../shared/shared.module.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import type { Clock } from '../shared/kernel/clock.js';
import { AssignCompanySlaPolicy, GetCompanySlaPolicies, ListCompanySlaAssignments } from './application/company-sla-policies.js';
import { GetCompanyTags, ListCompanyTagAssignments, SetCompanyTags } from './application/company-tags.js';
import type { CompanySlaAssignments } from './application/ports/company-sla-assignments.js';
import type { CompanyTagAssignments } from './application/ports/company-tag-assignments.js';
import type { SlaCompanyDirectory } from './application/ports/sla-company.directory.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductMemberReadPolicy } from './application/product-member-read.policy.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import type { SignatureFileStore } from './application/ports/signature-file.store.js';
import type { SignatureFileRetentionReader } from './application/ports/signature-file-retention.reader.js';
import { ExpireSignatureAttachments } from './application/signature-attachment-expiry.js';
import type { SignatureFilesInUseReader } from './application/ports/signature-files-in-use.reader.js';
import { AddSignatureAttachment, ListSignatureAttachments, OpenSignatureAttachment, RemoveSignatureAttachment } from './application/signature-attachments.js';
import type { SignatureAttachmentDeps } from './application/signature-attachments.js';
import type { SignatureAttachmentRepository } from './domain/signature-attachment.repository.js';
import { MAX_SIGNATURE_FILE_BYTES } from './domain/signature-files.js';
import { SignatureAttachmentsController } from './infrastructure/http/signature-attachments.controller.js';
import { ExpireSignatureAttachmentsTaskHandler } from './infrastructure/signature-files/expire-signature-attachments.task-handler.js';
import { SignatureRetentionConfiguredHandler } from './infrastructure/signature-files/signature-retention-configured.handler.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { TagCatalogRepository } from './domain/tag-catalog.repository.js';
import { ContactsSlaCompanyDirectory } from './infrastructure/contacts-sla-company.directory.js';
import { ProductsController } from './infrastructure/http/products.controller.js';
import { ProductAliasesController } from './infrastructure/http/product-aliases.controller.js';
import { ProductGroupsController } from './infrastructure/http/product-groups.controller.js';
import { SlaPoliciesController } from './infrastructure/http/sla-policies.controller.js';
import { StatusesController } from './infrastructure/http/statuses.controller.js';
import { WorkflowsController } from './infrastructure/http/workflows.controller.js';
import { WorkflowCanvasController } from './infrastructure/http/workflow-canvas.controller.js';
import { MyTopicsController } from './infrastructure/http/my-topics.controller.js';
import { CustomFieldsController } from './infrastructure/http/custom-fields.controller.js';
import { OrganizationCustomFieldsController } from './infrastructure/http/organization-custom-fields.controller.js';
import { InternalRequestTargetsController } from './infrastructure/http/internal-request-targets.controller.js';
import { TicketMoveTargetsController } from './infrastructure/http/ticket-move-targets.controller.js';
import { CompanyTagsController } from './infrastructure/http/company-tags.controller.js';
import { TagsController } from './infrastructure/http/tags.controller.js';
import { TopicsController } from './infrastructure/http/topics.controller.js';
import { TeamsController } from './infrastructure/http/teams.controller.js';
import { PublicWidgetAppearanceController } from './infrastructure/http/public-widget-appearance.controller.js';
import { WidgetAppearanceAddressGuard } from './infrastructure/http/widget-appearance-address.guard.js';
import { ProductGroupWidgetLogosController } from './infrastructure/http/product-group-widget-logos.controller.js';
import { ProductBrandController } from './infrastructure/http/product-brand.controller.js';
import { ProductPublicPagesController } from './infrastructure/http/product-public-pages.controller.js';
import { ProductWidgetLogosController } from './infrastructure/http/product-widget-logos.controller.js';
import { PublicWidgetLogoController } from './infrastructure/http/public-widget-logo.controller.js';
import { WidgetLogoAddressGuard } from './infrastructure/http/widget-logo-address.guard.js';
import { WidgetLogoUploadInterceptor } from './infrastructure/http/widget-logo-upload.interceptor.js';
import { WidgetLogoUrls } from './infrastructure/http/widget-logo-urls.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { ProductsModule } from './products.module.js';
import { CUSTOM_FIELD_UNIFICATION_PROVIDERS } from './custom-field-unification.providers.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { AutomationRuleStoreModule } from '../automations/automation-rule-store.module.js';
import { COMPANY_SLA_ASSIGNMENTS, COMPANY_TAG_ASSIGNMENTS, PRODUCT_REPOSITORY, SIGNATURE_ATTACHMENT_DEPS, SIGNATURE_ATTACHMENT_REPOSITORY, SIGNATURE_FILE_STORE, SLA_COMPANY_DIRECTORY, TAG_CATALOG_REPOSITORY, SIGNATURE_FILES_IN_USE_READER, WIDGET_APPEARANCE_RATE_LIMITER, WIDGET_LOGO_RATE_LIMITER, WIDGET_LOGO_URLS } from './products.tokens.js';

/** ADR-0107 §18: a flood guard only, generous enough for the page views behind one office's address (each widget start reads it once). */
const WIDGET_APPEARANCE_RATE_LIMIT = { limit: 600, windowSeconds: 60, maxKeys: 10_000 };
/** ADR-0107 §21: a flood guard only; each widget start loads at most its two logos once, then they are cached forever. */
const WIDGET_LOGO_RATE_LIMIT = { limit: 1200, windowSeconds: 60, maxKeys: 10_000 };

/**
 * ADR-0072 §7, §10 for the signature files (ADR-0087 §5): the daily purge of the detached ones, brought forward when the retention is saved. Registered
 * before the runner and the dispatcher start (a late registration fails the boot).
 */
@Injectable()
class SignatureFileExpiryRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(EVENT_HANDLER_REGISTRY) private readonly events: EventHandlerRegistry,
    @Inject(ExpireSignatureAttachments) private readonly expiry: ExpireSignatureAttachments,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new ExpireSignatureAttachmentsTaskHandler(this.expiry));
    this.events.register(new SignatureRetentionConfiguredHandler(this.scheduler));
  }
}

/**
 * The HTTP side of the products context (ADR-0016): the controllers of the configuration API. They authenticate with the guards of the identity context, which imports
 * `ProductsModule` for its ports, so they live in a module of their own instead of in `ProductsModule` (that would be a cycle). For the same reason the use cases of the SLA
 * policies and the company tags that name companies of the organization (ADR-0060 §3, §6, ADR-0091 §3) are built here: contacts imports `ProductsModule`, so only this module sees the company registry. So
 * are the use cases of the signature's files (ADR-0087 §5): their bytes go to ticketing's attachment store, and ticketing imports `ProductsModule`; so is
 * their purge (ADR-0072 §7), which asks ticketing's `AttachmentRetentionReader` for the organization's retention.
 */
@Module({
  // ContactsModule: the customer guard of `MyTopicsController` and the company registry; TicketingModule: the attachment store and the scanner of the signature's files
  // SchedulingModule, EventingModule: the purge of the detached signature files, its task and its audit event
  imports: [IdentityModule, ProductsModule, ProductErasureModule, AnalyticsModule, ContactsModule, TicketingModule, MongoModule, SharedModule, SchedulingModule, EventingModule, TicketStoreModule, AutomationRuleStoreModule, ConfigModule.forFeature(attachmentsConfig), ConfigModule.forFeature(apiPublicUrlConfig)],
  controllers: [ProductsController, ProductGroupsController, ProductAliasesController, TeamsController, StatusesController, WorkflowsController, WorkflowCanvasController, TopicsController, MyTopicsController, CustomFieldsController, OrganizationCustomFieldsController, InternalRequestTargetsController, TicketMoveTargetsController, SlaPoliciesController, SignatureAttachmentsController, TagsController, CompanyTagsController, PublicWidgetAppearanceController, ProductWidgetLogosController, ProductBrandController, ProductPublicPagesController, ProductGroupWidgetLogosController, PublicWidgetLogoController],
  providers: [
    // ADR-0115 §3: what a deleted product takes with it in this context. Registered here, not in ProductsModule, because the signature file store is bound here.
    productEraserRegistration(
      'products',
      (docs: ProductsOwnCollections, widgetLogos: WidgetLogoStore, signatureFiles: SignatureFileStore) => new ProductsProductEraser(docs, { widgetLogos, signatureFiles, logger: new NestAppLogger(ProductsProductEraser.name) }),
      [PRODUCTS_OWN_COLLECTIONS, WIDGET_LOGO_STORE, SIGNATURE_FILE_STORE],
    ),
    { provide: WIDGET_APPEARANCE_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, WIDGET_APPEARANCE_RATE_LIMIT), inject: [CLOCK] },
    WidgetAppearanceAddressGuard,
    { provide: WIDGET_LOGO_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, WIDGET_LOGO_RATE_LIMIT), inject: [CLOCK] },
    WidgetLogoAddressGuard,
    WidgetLogoUploadInterceptor,
    // ADR-0107 §21: the logos' public URLs are absolute, on the API's public URL (F65), like the satisfaction survey links.
    { provide: WIDGET_LOGO_URLS, useFactory: (config: ConfigType<typeof apiPublicUrlConfig>) => new WidgetLogoUrls(config.publicUrl), inject: [apiPublicUrlConfig.KEY] },
    // ADR-0087 §5, assumption A6: the checks of an upload of ADR-0049 (type sniffed from the content, scanner), only the raster types a browser draws, 1 MiB each.
    {
      provide: SIGNATURE_FILE_STORE,
      useFactory: (store: AttachmentStore, scanner: MalwareScanner, config: AttachmentsConfig): SignatureFileStore =>
        new TicketingCannedResponseFiles(store, scanner, { ...config.limits, maxFileBytes: Math.min(config.limits.maxFileBytes, MAX_SIGNATURE_FILE_BYTES) }, INLINE_ATTACHMENT_TYPES),
      inject: [ATTACHMENT_STORE, MALWARE_SCANNER, attachmentsConfig.KEY],
    },
    {
      provide: SIGNATURE_ATTACHMENT_DEPS,
      useFactory: (products: ProductRepository, files: SignatureAttachmentRepository, fileStore: SignatureFileStore, scheduler: Scheduler, unitOfWork: UnitOfWork, contexts: DomainContextFactory): SignatureAttachmentDeps => ({
        products,
        files,
        fileStore,
        scheduler,
        unitOfWork,
        contexts,
        configuration: new ProductConfigurationPolicy(),
        reads: new ProductMemberReadPolicy(),
      }),
      inject: [PRODUCT_REPOSITORY, SIGNATURE_ATTACHMENT_REPOSITORY, SIGNATURE_FILE_STORE, SCHEDULER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    { provide: AddSignatureAttachment, useFactory: (deps: SignatureAttachmentDeps) => new AddSignatureAttachment(deps), inject: [SIGNATURE_ATTACHMENT_DEPS] },
    { provide: ListSignatureAttachments, useFactory: (deps: SignatureAttachmentDeps) => new ListSignatureAttachments(deps), inject: [SIGNATURE_ATTACHMENT_DEPS] },
    { provide: RemoveSignatureAttachment, useFactory: (deps: SignatureAttachmentDeps) => new RemoveSignatureAttachment(deps), inject: [SIGNATURE_ATTACHMENT_DEPS] },
    { provide: OpenSignatureAttachment, useFactory: (deps: SignatureAttachmentDeps) => new OpenSignatureAttachment(deps), inject: [SIGNATURE_ATTACHMENT_DEPS] },
    {
      provide: ExpireSignatureAttachments,
      // The reader the expiry of the ticket attachments asks (ADR-0072 §5): the organization's «Conservar los adjuntos», read on every run.
      useFactory: (deps: SignatureAttachmentDeps, inUse: SignatureFilesInUseReader, retention: SignatureFileRetentionReader, events: EventRecorder, metrics: Metrics | undefined) =>
        new ExpireSignatureAttachments({ files: deps.files, fileStore: deps.fileStore, inUse, retention, events, unitOfWork: deps.unitOfWork, contexts: deps.contexts, logger: new NestAppLogger(ExpireSignatureAttachments.name), metrics: metrics ?? NOOP_METRICS }),
      inject: [SIGNATURE_ATTACHMENT_DEPS, SIGNATURE_FILES_IN_USE_READER, ATTACHMENT_RETENTION_READER, EVENT_RECORDER, { token: METRICS, optional: true }],
    },
    SignatureFileExpiryRegistration,
    // ADR-0120 §5 «Unificar»: the background task of a unification and its handler.
    ...CUSTOM_FIELD_UNIFICATION_PROVIDERS,
    AttachmentUploadInterceptor,
    { provide: SLA_COMPANY_DIRECTORY, useFactory: (companies: CompanyRepository) => new ContactsSlaCompanyDirectory(companies), inject: [COMPANY_REPOSITORY] },
    {
      provide: AssignCompanySlaPolicy,
      useFactory: (products: ProductRepository, assignments: CompanySlaAssignments, companies: SlaCompanyDirectory, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new AssignCompanySlaPolicy(products, assignments, companies, new ProductConfigurationPolicy(), uow, contexts),
      inject: [PRODUCT_REPOSITORY, COMPANY_SLA_ASSIGNMENTS, SLA_COMPANY_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ListCompanySlaAssignments,
      useFactory: (products: ProductRepository, assignments: CompanySlaAssignments, companies: SlaCompanyDirectory) => new ListCompanySlaAssignments(products, assignments, companies, new ProductReadPolicy()),
      inject: [PRODUCT_REPOSITORY, COMPANY_SLA_ASSIGNMENTS, SLA_COMPANY_DIRECTORY],
    },
    {
      provide: GetCompanySlaPolicies,
      useFactory: (products: ProductRepository, assignments: CompanySlaAssignments, companies: SlaCompanyDirectory) => new GetCompanySlaPolicies(products, assignments, companies),
      inject: [PRODUCT_REPOSITORY, COMPANY_SLA_ASSIGNMENTS, SLA_COMPANY_DIRECTORY],
    },
    {
      provide: SetCompanyTags,
      useFactory: (products: ProductRepository, catalogs: TagCatalogRepository, assignments: CompanyTagAssignments, companies: SlaCompanyDirectory, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new SetCompanyTags(products, catalogs, assignments, companies, new ProductConfigurationPolicy(), uow, contexts),
      inject: [PRODUCT_REPOSITORY, TAG_CATALOG_REPOSITORY, COMPANY_TAG_ASSIGNMENTS, SLA_COMPANY_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ListCompanyTagAssignments,
      useFactory: (assignments: CompanyTagAssignments, companies: SlaCompanyDirectory) => new ListCompanyTagAssignments(assignments, companies, new ProductMemberReadPolicy()),
      inject: [COMPANY_TAG_ASSIGNMENTS, SLA_COMPANY_DIRECTORY],
    },
    {
      provide: GetCompanyTags,
      useFactory: (products: ProductRepository, assignments: CompanyTagAssignments, companies: SlaCompanyDirectory) => new GetCompanyTags(products, assignments, companies),
      inject: [PRODUCT_REPOSITORY, COMPANY_TAG_ASSIGNMENTS, SLA_COMPANY_DIRECTORY],
    },
  ],
})
export class ProductsHttpModule {}
