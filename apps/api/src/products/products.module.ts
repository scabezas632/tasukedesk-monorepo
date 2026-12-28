import { Inject, Injectable, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { customerPublicUrlConfig } from '../config/customer-public-url.config.js';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { WidgetLogoUrls } from './infrastructure/http/widget-logo-urls.js';
import type { ProductSlaReader } from './application/ports/product-sla.reader.js';
import { ProductsPublicPageAppearanceDirectory } from './infrastructure/public-page-appearance.directory.js';
import { ProductsStatusPageAppearanceDirectory } from './infrastructure/status-page-appearance.directory.js';
import { attachmentsConfig } from '../ticketing/infrastructure/attachments/attachments.config.js';
import { WIDGET_LOGO_EXPORTS, WIDGET_LOGO_PROVIDERS } from './infrastructure/widget-logos/widget-logo.providers.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantResolver } from '../shared/infrastructure/tenancy/tenant-resolver.js';
import { GLOBAL_DIRECTORY, TENANT_RESOLVER } from '../shared/infrastructure/directory/directory.tokens.js';
import type { GlobalDirectory } from '../shared/infrastructure/directory/global-directory.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { OnModuleInit } from '@nestjs/common';
import { productsCustomFieldEventSchemas, productsEventSchemas, productsStatusEventSchemas, productsTagEventSchemas, productsTopicEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { AgentStoreModule } from '../identity/agent-store.module.js';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { ProductErasureModule } from './product-erasure.module.js';
import { PRODUCT_DELETION_EXPORTS, PRODUCT_DELETION_PROVIDERS } from './product-deletion.providers.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { AutomationRuleStoreModule } from '../automations/automation-rule-store.module.js';
import { CannedResponseStoreModule } from '../canned-responses/canned-response-store.module.js';
import type { WidgetAppearanceSettings } from '../installation/application/ports/widget-appearance-settings.js';
import type { ProductWidgetAppearances } from '../installation/application/ports/product-widget-appearances.js';
import { WIDGET_APPEARANCE_SETTINGS } from '../installation/installation.tokens.js';
import { WidgetAppearanceSettingsModule } from '../installation/widget-appearance-settings.module.js';
import { InstallationWidgetAppearanceReader, InstallationWidgetAppearanceRevision } from './infrastructure/installation-widget-appearance.reader.js';
import { MongoProductWidgetAppearances } from './infrastructure/product-widget-appearances.js';
import { ProductsPublicWidgetAppearanceDirectory } from './infrastructure/public-widget-appearance.directory.js';
import { GetPublicWidgetAppearance } from './application/public-widget-appearance.js';
import type { OrganizationWidgetAppearanceReader } from './application/product-widget-appearance.js';
import { ORGANIZATION_WIDGET_APPEARANCE_READER, PRODUCT_WIDGET_APPEARANCES, STATUS_CATALOG_MODEL, WIDGET_APPEARANCE_REVISION } from './products.tokens.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { ID_GENERATOR } from '../shared/shared.tokens.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { FinishInformationRequestedRollout } from './application/finish-information-requested-rollout.js';
import { MongoInformationRequestedBackfill } from './infrastructure/persistence/mongo-information-requested-backfill.js';
import { FinishInformationRequestedRolloutTaskHandler } from './infrastructure/scheduling/finish-information-requested-rollout.task-handler.js';
import type { StatusCatalogDoc } from './infrastructure/persistence/status-catalog.schema.js';
import { TICKET_SIGNATURE_FILES_IN_USE_READER, TICKET_TEAM_OWNERSHIP_READER, TICKET_TOPIC_USAGE_READER } from '../ticketing/ticketing.tokens.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { AGGREGATE_WRITER, EVENT_HANDLER_REGISTRY, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { AddTeamMember } from './application/add-team-member.js';
import { ChangeTeamLevel } from './application/change-team-level.js';
import { ProductRenamePolicy } from './application/product-rename.policy.js';
import { RenameProduct } from './application/rename-product.js';
import { DeactivateProduct, ReactivateProduct } from './application/product-activation.js';
import { RenameTeam } from './application/rename-team.js';
import { CreateProduct } from './application/create-product.js';
import type { ProductOwnerGrant } from './application/ports/product-owner-grant.port.js';
import { CreateTeam } from './application/create-team.js';
import { ProductCreationPolicy } from './application/product-creation.policy.js';
import { ProductReadiness } from './application/product-readiness.js';
import type { AgentProductAccessQuery } from './application/ports/agent-product-access.query.js';
import type { TeamTicketOwnershipReader } from './application/ports/team-ticket-ownership.reader.js';
import { RemoveAgentFromProductTeams } from './application/remove-agent-from-product-teams.js';
import { RemoveTeamMember } from './application/remove-team-member.js';
import { TeamAdministrationPolicy } from './application/team-administration.policy.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { StatusCatalogRepository } from './domain/status-catalog.repository.js';
import type { TeamRepository } from './domain/team.repository.js';
import type { WorkflowRepository } from './domain/workflow.repository.js';
import { IntegrationSettingsModule } from '../installation/integration-settings.module.js';
import { PRODUCT_CONFIGURATION_EXPORTS, PRODUCT_CONFIGURATION_PROVIDERS } from './product-configuration.providers.js';
import { CustomerAcademySource } from './application/customer-academy-source.js';
import { CustomerProductSource } from './application/customer-product-source.js';
import { CUSTOM_FIELD_EXPORTS, CUSTOM_FIELD_PROVIDERS } from './custom-field.providers.js';
import { PRODUCT_READ_EXPORTS, PRODUCT_READ_PROVIDERS } from './product-read.providers.js';
import { AgentDeactivatedHandler } from './infrastructure/messaging/agent-deactivated.handler.js';
import { ProductRoleChangedHandler } from './infrastructure/messaging/product-role-changed.handler.js';
import { ProductRoleRevokedHandler } from './infrastructure/messaging/product-role-revoked.handler.js';
import { MongoProductRepository } from './infrastructure/persistence/mongo-product.repository.js';
import { MongoTeamRepository } from './infrastructure/persistence/mongo-team.repository.js';
import { ProductSchema } from './infrastructure/persistence/product.schema.js';
import { MongoGroupMembershipDirectory } from './infrastructure/persistence/mongo-group-membership.directory.js';
import type { ProductDoc } from './infrastructure/persistence/product.schema.js';
import { TeamSchema } from './infrastructure/persistence/team.schema.js';
import { MongoSignatureAttachmentRepository } from './infrastructure/persistence/mongo-signature-attachment.repository.js';
import { ProductsSignatureFileExpiryPreview } from './infrastructure/signature-files/signature-file-expiry-preview.js';
import { CountExpirableSignatureFiles } from './application/signature-attachment-expiry.js';
import type { SignatureAttachmentRepository } from './domain/signature-attachment.repository.js';
import type { SignatureFileExpiryPreview } from '../installation/application/ports/signature-file-expiry-preview.js';
import type { SignatureFilesInUseReader } from './application/ports/signature-files-in-use.reader.js';
import { SignatureAttachmentSchema } from './infrastructure/persistence/signature-attachment.schema.js';
import type { SignatureAttachmentDoc } from './infrastructure/persistence/signature-attachment.schema.js';
import type { TeamDoc } from './infrastructure/persistence/team.schema.js';
import { CustomerIdentityDirectory } from './infrastructure/customer-identity.directory.js';
import { ProductExistenceDirectory } from './infrastructure/product-existence.directory.js';
import { ProductsEscalationTeamDirectory } from './infrastructure/escalation-team.directory.js';
import { ProductsCannedResponseProductDirectory, ProductsCannedResponseTeamDirectory, ProductsCannedResponseTopicDirectory } from './infrastructure/canned-response-directories.js';
import { AUTOMATION_PRODUCT_DIRECTORY, AUTOMATION_PRODUCT_LIST, AUTOMATION_PRODUCT_NOTICES } from '../automations/automations.tokens.js';
import { ProductsAutomationDirectory } from './infrastructure/automation-directories.js';
import { CANNED_RESPONSE_PRODUCT_DIRECTORY, CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY } from '../canned-responses/canned-responses.tokens.js';
import { KnowledgeStoreModule } from '../knowledge/knowledge-store.module.js';
import { BULLETIN_PRODUCTS, BULLETINS_WIDGET_DIRECTORY, STATUS_PAGE_APPEARANCE } from '../bulletins/bulletins.tokens.js';
import { ProductsBulletinsProductNames, ProductsBulletinsWidgetDirectory } from './infrastructure/products-bulletins-widget.directory.js';
import { ACADEMY_PORTAL_LOOKS, ACADEMY_PORTAL_OWNERS, KNOWLEDGE_APPEARANCE_DIRECTORY, KNOWLEDGE_CALENDAR, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_PUBLIC_PAGE_APPEARANCE_DIRECTORY, KNOWLEDGE_TOPIC_DIRECTORY } from '../knowledge/knowledge.tokens.js';
import { ProductsAcademyPortalLooks } from './infrastructure/products-academy-portal-looks.js';
import { ProductsAcademyPortalOwners } from './infrastructure/products-academy-portal-owners.js';
import { ProductsKnowledgeCustomerSource } from './infrastructure/products-knowledge-customer.source.js';
import { ProductsKnowledgeCalendar, ProductsKnowledgeProductDirectory, ProductsKnowledgeTopicDirectory } from './infrastructure/products-knowledge-product.directory.js';
import { ProductsStatusBoardDirectory, TICKET_STATUS_BOARD_DIRECTORY } from './infrastructure/ticketing-status-board.directory.js';
import { ProductsActivityDirectory, ProductsAliasDirectory, ProductsCompanyTagDirectory, ProductsCustomFieldFormDirectory, ProductsIntakeDirectory, ProductsInternalRequestTargetDirectory, ProductsStatusDirectory, ProductsReplySettingsDirectory, ProductsTagDirectory, ProductsTeamDirectory, ProductsTopicDirectory, ProductsWidgetOriginDirectory, ProductsWorkflowDirectory, ProductsWorkflowMigrationDirectory } from './infrastructure/ticketing-directories.js';
import { TeamMembershipDirectory } from './infrastructure/team-membership.directory.js';
import { SLA_POLICY_EXPORTS, SLA_POLICY_PROVIDERS } from './sla-policies.providers.js';
import {
  AGENT_PRODUCT_ACCESS,
  PRODUCT_OWNER_GRANT,
  CUSTOMER_IDENTITY_DIRECTORY,
  PRODUCT_EXISTENCE_DIRECTORY,
  PRODUCT_MODEL,
  PRODUCT_REPOSITORY,
  SIGNATURE_ATTACHMENT_MODEL,
  SIGNATURE_ATTACHMENT_REPOSITORY,
  SIGNATURE_FILE_EXPIRY_PREVIEW,
  STATUS_CATALOG_REPOSITORY,
  TEAM_MEMBERSHIP_DIRECTORY,
  TEAM_MODEL,
  TEAM_REPOSITORY,
  SIGNATURE_FILES_IN_USE_READER,
  TEAM_TICKET_OWNERSHIP_READER,
  TOPIC_TICKET_USAGE_READER,
  TICKET_INTAKE_DIRECTORY,
  TICKET_PRODUCT_ACTIVITY_DIRECTORY,
  TICKET_STATUS_DIRECTORY,
  TICKET_TEAM_DIRECTORY,
  ESCALATION_TEAM_DIRECTORY,
  TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY,
  TICKET_REPLY_SETTINGS_DIRECTORY,
  PRODUCT_SLA_READER,
  TICKET_WORKFLOW_DIRECTORY,
  TICKET_WORKFLOW_MIGRATION_DIRECTORY,
  TICKET_TOPIC_DIRECTORY,
  TICKET_INTERNAL_REQUEST_TARGET_DIRECTORY,
  TICKET_TAG_DIRECTORY,
  TICKET_COMPANY_TAG_DIRECTORY,
  COMPANY_TAG_ASSIGNMENTS,
  TAG_CATALOG_REPOSITORY,
  TOPIC_TREE_REPOSITORY,
  WORKFLOW_REPOSITORY,
} from './products.tokens.js';
import type { TopicTreeRepository } from './domain/topic-tree.repository.js';
import type { TagCatalogRepository } from './domain/tag-catalog.repository.js';
import type { CompanyTagAssignments } from './application/ports/company-tag-assignments.js';
import type { ProductReader } from './application/ports/product.reader.js';
import { ProductsTriageDirectory } from './infrastructure/ticketing-directories.js';
import { CUSTOM_FIELD_CATALOG_REPOSITORY, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, PRODUCT_READER, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TICKET_TRIAGE_DIRECTORY, TICKET_WIDGET_ORIGIN_DIRECTORY } from './products.tokens.js';
import type { CustomFieldCatalogRepository } from './domain/custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from './domain/organization-custom-field-catalog.repository.js';
import { ALIAS_AUTOMATION_RULE_REFERENCES, GROUP_MEMBERSHIP_DIRECTORY, PRODUCT_GROUP_MODEL, PRODUCT_GROUP_REPOSITORY, TICKET_ALIAS_DIRECTORY, WIDGET_LOGO_STORE } from './products.tokens.js';
import type { WidgetLogoStore } from './application/ports/widget-logos.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoProductGroupRepository } from './infrastructure/persistence/mongo-product-group.repository.js';
import { ProductGroupSchema } from './infrastructure/persistence/product-group.schema.js';
import type { ProductGroupDoc } from './infrastructure/persistence/product-group.schema.js';
import type { ProductGroupRepository } from './domain/product-group.repository.js';
import type { AliasAutomationRuleReferences } from './application/ports/alias-automation-rule-references.js';
import { ConfigureProductGroupCustomerIdentity, CreateProductGroup, DeleteProductGroup, GetProductGroup, ListProductGroups, RenameProductGroup } from './application/product-group-administration.js';
import { AddProductGroupMember, RemoveProductGroupMember } from './application/product-group-members.js';
import { AddGroupAlias, RemoveGroupAlias, RenameGroupAlias, ReorderGroupAliases } from './application/product-group-aliases.js';
import { GetProductGroupTopics } from './application/product-group-topics.js';
import { ConfigureProductGroupWidgetAppearance, GetProductGroupWidgetAppearance } from './application/product-group-widget-appearance.js';
import { ListCustomerAliases } from './application/list-customer-aliases.js';
import { ListProductAliases } from './application/list-product-aliases.js';
import { ProductMemberReadPolicy } from './application/product-member-read.policy.js';
import type { WidgetAppearanceRevision } from './application/product-widget-appearance.js';

/**
 * The use cases of the product groups (ADR-0116 §1, §4-§6, §10), all for the TENANT_ADMIN (`ProductCreationPolicy`) but `ListProductAliases` (the agents of a product, §14, §15) and `ListCustomerAliases`, the read of a group's
 * customer (§9, `GET /v1/me/aliases`, served beside the other customer routes of the ticketing context), exported for the HTTP modules.
 */
const PRODUCT_GROUP_USE_CASES = [
  CreateProductGroup, RenameProductGroup, DeleteProductGroup, ConfigureProductGroupCustomerIdentity, ListProductGroups, GetProductGroup,
  AddProductGroupMember, RemoveProductGroupMember, AddGroupAlias, RenameGroupAlias, ReorderGroupAliases, RemoveGroupAlias,
  GetProductGroupWidgetAppearance, ConfigureProductGroupWidgetAppearance, ListCustomerAliases, GetProductGroupTopics, ListProductAliases,
] as const;

/** One group change: the repository, the policy and a unit of work (the shape of every group command but the members, the aliases and the appearance). */
const groupChange = <T>(useCase: new (groups: ProductGroupRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => T) => ({
  provide: useCase,
  useFactory: (groups: ProductGroupRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new useCase(groups, policy, uow, contexts),
  inject: [PRODUCT_GROUP_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
});

/**
 * A group change that removes aliases (ADR-0116 §14): it also pauses the automation rules that name them, through the automations adapter, in its unit of work.
 */
const aliasRemoval = <T>(
  useCase: new (groups: ProductGroupRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, rules: AliasAutomationRuleReferences) => T,
) => ({
  provide: useCase,
  useFactory: (groups: ProductGroupRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, rules: AliasAutomationRuleReferences) =>
    new useCase(groups, policy, uow, contexts, rules),
  inject: [PRODUCT_GROUP_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ALIAS_AUTOMATION_RULE_REFERENCES],
});

const PRODUCT_GROUP_PROVIDERS = [
  { provide: PRODUCT_GROUP_MODEL, useFactory: (models: TenantModels) => models.model<ProductGroupDoc>('ProductGroup', ProductGroupSchema), inject: [TENANT_MODELS] },
  {
    provide: PRODUCT_GROUP_REPOSITORY,
    // The group and its entries in the global directory (ADR-0030 §3, ADR-0116 §1: its issuer unique among products and groups), written in one unit of work.
    useFactory: (model: Model<ProductGroupDoc>, writer: AggregateWriter, tenants: TenantContext, directory: GlobalDirectory) => new MongoProductGroupRepository(new TenantScopedCollection(model, tenants), writer, directory),
    inject: [PRODUCT_GROUP_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, GLOBAL_DIRECTORY],
  },
  groupChange(CreateProductGroup),
  groupChange(RenameProductGroup),
  {
    provide: DeleteProductGroup,
    // ADR-0107 §21: the group's own logos go with it, from the store its upload wrote them to.
    useFactory: (groups: ProductGroupRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory, rules: AliasAutomationRuleReferences, store: WidgetLogoStore) =>
      new DeleteProductGroup(groups, policy, uow, contexts, rules, { store, logger: new NestAppLogger(DeleteProductGroup.name) }),
    inject: [PRODUCT_GROUP_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ALIAS_AUTOMATION_RULE_REFERENCES, WIDGET_LOGO_STORE],
  },
  groupChange(ConfigureProductGroupCustomerIdentity),
  aliasRemoval(RemoveProductGroupMember),
  groupChange(RenameGroupAlias),
  groupChange(ReorderGroupAliases),
  aliasRemoval(RemoveGroupAlias),
  {
    provide: ListCustomerAliases,
    useFactory: (groups: ProductGroupRepository, products: ProductRepository, trees: TopicTreeRepository) => new ListCustomerAliases(groups, products, trees),
    inject: [PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY],
  },
  {
    // ADR-0116 §14, §15: the aliases that point at a product, for the agents of the product (its rule editor and its report filters).
    provide: ListProductAliases,
    useFactory: (groups: ProductGroupRepository, products: ProductRepository, trees: TopicTreeRepository, policy: ProductMemberReadPolicy) => new ListProductAliases(groups, products, trees, policy),
    inject: [PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY, ProductMemberReadPolicy],
  },
  {
    provide: TICKET_ALIAS_DIRECTORY,
    useFactory: (groups: ProductGroupRepository, products: ProductRepository, trees: TopicTreeRepository) => new ProductsAliasDirectory(groups, products, trees),
    inject: [PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY],
  },
  { provide: ListProductGroups, useFactory: (groups: ProductGroupRepository, policy: ProductCreationPolicy) => new ListProductGroups(groups, policy), inject: [PRODUCT_GROUP_REPOSITORY, ProductCreationPolicy] },
  {
    provide: GetProductGroup,
    useFactory: (groups: ProductGroupRepository, products: ProductRepository, trees: TopicTreeRepository, policy: ProductCreationPolicy) => new GetProductGroup(groups, products, trees, policy),
    inject: [PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY, ProductCreationPolicy],
  },
  {
    provide: AddProductGroupMember,
    useFactory: (groups: ProductGroupRepository, products: ProductRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new AddProductGroupMember(groups, products, policy, uow, contexts),
    inject: [PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: AddGroupAlias,
    useFactory: (groups: ProductGroupRepository, trees: TopicTreeRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new AddGroupAlias(groups, trees, policy, uow, contexts),
    inject: [PRODUCT_GROUP_REPOSITORY, TOPIC_TREE_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: GetProductGroupTopics,
    useFactory: (groups: ProductGroupRepository, trees: TopicTreeRepository, policy: ProductCreationPolicy) => new GetProductGroupTopics(groups, trees, policy),
    inject: [PRODUCT_GROUP_REPOSITORY, TOPIC_TREE_REPOSITORY, ProductCreationPolicy],
  },
  {
    provide: GetProductGroupWidgetAppearance,
    useFactory: (groups: ProductGroupRepository, organization: OrganizationWidgetAppearanceReader, policy: ProductCreationPolicy) => new GetProductGroupWidgetAppearance(groups, organization, policy),
    inject: [PRODUCT_GROUP_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER, ProductCreationPolicy],
  },
  {
    provide: ConfigureProductGroupWidgetAppearance,
    // The shared revision of the organization's appearance (ADR-0107 §22), bumped in the same unit of work as a product's save.
    useFactory: (groups: ProductGroupRepository, organization: OrganizationWidgetAppearanceReader, revision: WidgetAppearanceRevision, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
      new ConfigureProductGroupWidgetAppearance(groups, organization, revision, policy, uow, contexts),
    inject: [PRODUCT_GROUP_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER, WIDGET_APPEARANCE_REVISION, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
];

/** Registers the payload contract of every products event before the dispatcher starts (ADR-0021). */
@Injectable()
class ProductsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    const all = { ...productsEventSchemas, ...productsStatusEventSchemas, ...productsWorkflowEventSchemas, ...productsTopicEventSchemas, ...productsTagEventSchemas, ...productsCustomFieldEventSchemas };
    for (const [type, schema] of Object.entries(all)) this.schemas.register(type, schema);
  }
}

/**
 * Registers the products consumers of other contexts' events before the dispatcher starts (a late registration fails
 * the boot, see `EventHandlerRegistry`): revoking a product role in identity, or changing it to VIEWER (ADR-0121 §4),
 * removes the agent from that product's teams, and deactivating an agent removes it from all of them.
 */
@Injectable()
class ProductsHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(RemoveAgentFromProductTeams) private readonly removeAgent: RemoveAgentFromProductTeams,
  ) {}

  onModuleInit(): void {
    this.registry.register(new ProductRoleRevokedHandler(this.removeAgent));
    this.registry.register(new ProductRoleChangedHandler(this.removeAgent));
    this.registry.register(new AgentDeactivatedHandler(this.removeAgent));
  }
}

/** Registers the products scheduler tasks before the runner starts: the post-rollout step of the INFORMATION_REQUESTED status (ADR-0125 §5). */
@Injectable()
class ProductsTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(FinishInformationRequestedRollout) private readonly rollout: FinishInformationRequestedRollout,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new FinishInformationRequestedRolloutTaskHandler(this.rollout));
  }
}

/**
 * Products context (ADR-0017, ADR-0019, ADR-0020, ADR-0025): products with their immutable prefix, teams with their level
 * and members, and the product's configuration: statuses on fixed categories, the versioned workflow and topics
 * (`product-configuration.providers.ts`), all seeded by `CreateProduct`. No HTTP endpoints yet: the use cases are exported
 * for the admin API of a later slice. It serves two ports of the identity context (`TEAM_MEMBERSHIP_DIRECTORY`,
 * `PRODUCT_EXISTENCE_DIRECTORY`, bound there) and one of the contacts context (`CUSTOMER_IDENTITY_DIRECTORY`: how a product
 * verifies its customers), four of the ticketing context (`TICKET_*_DIRECTORY`: intake, topics, status categories, team
 * members) and asks one of identity (`AGENT_PRODUCT_ACCESS`, from `AgentStoreModule`) and one of ticketing
 * (`TEAM_TICKET_OWNERSHIP_READER`, from `TicketStoreModule`); no context imports another's domain.
 */
@Module({
  // ConfigModule: the attachments' store choice, which the widget logos follow (ADR-0107 §21), and the public URL their addresses start with
  imports: [MongoModule, EventingModule, SharedModule, SchedulingModule, AgentStoreModule, TicketStoreModule, EscalationStoreModule, ProductErasureModule, CannedResponseStoreModule, KnowledgeStoreModule, AutomationRuleStoreModule, WidgetAppearanceSettingsModule, IntegrationSettingsModule, ConfigModule.forFeature(attachmentsConfig), ConfigModule.forFeature(apiPublicUrlConfig), ConfigModule.forFeature(customerPublicUrlConfig)],
  providers: [
    { provide: PRODUCT_MODEL, useFactory: (models: TenantModels) => models.model<ProductDoc>('Product', ProductSchema), inject: [TENANT_MODELS] },
    { provide: TEAM_MODEL, useFactory: (models: TenantModels) => models.model<TeamDoc>('Team', TeamSchema), inject: [TENANT_MODELS] },
    { provide: SIGNATURE_ATTACHMENT_MODEL, useFactory: (models: TenantModels) => models.model<SignatureAttachmentDoc>('SignatureAttachment', SignatureAttachmentSchema), inject: [TENANT_MODELS] },
    {
      provide: SIGNATURE_ATTACHMENT_REPOSITORY,
      useFactory: (model: Model<SignatureAttachmentDoc>, tenants: TenantContext) => new MongoSignatureAttachmentRepository(new TenantScopedCollection(model, tenants)),
      inject: [SIGNATURE_ATTACHMENT_MODEL, TENANT_CONTEXT],
    },
    // ADR-0072 §10: the detached signature files the retention preview counts, with the count of their purge.
    {
      provide: SIGNATURE_FILE_EXPIRY_PREVIEW,
      useFactory: (files: SignatureAttachmentRepository, inUse: SignatureFilesInUseReader): SignatureFileExpiryPreview => new ProductsSignatureFileExpiryPreview(new CountExpirableSignatureFiles(files, inUse)),
      inject: [SIGNATURE_ATTACHMENT_REPOSITORY, SIGNATURE_FILES_IN_USE_READER],
    },
    // ADR-0107 §22: the organization's widget options every product inherits (installation's store, from `WidgetAppearanceSettingsModule`), and what products
    // offers installation back: every product's own options, checked on an organization change.
    {
      provide: ORGANIZATION_WIDGET_APPEARANCE_READER,
      useFactory: (settings: WidgetAppearanceSettings) => new InstallationWidgetAppearanceReader(settings),
      inject: [WIDGET_APPEARANCE_SETTINGS],
    },
    // ADR-0107 §18: the public read of the resolved appearance by the widget's product-key, or a group's group-key (ADR-0116 §5; the tenant of the key stamped before anything is read).
    {
      provide: GetPublicWidgetAppearance,
      useFactory: (products: ProductRepository, groups: ProductGroupRepository, tenants: TenantResolver, organization: OrganizationWidgetAppearanceReader) =>
        new GetPublicWidgetAppearance(new ProductsPublicWidgetAppearanceDirectory(products, groups, tenants), organization),
      inject: [PRODUCT_REPOSITORY, PRODUCT_GROUP_REPOSITORY, TENANT_RESOLVER, ORGANIZATION_WIDGET_APPEARANCE_READER],
    },
    { provide: WIDGET_APPEARANCE_REVISION, useFactory: (settings: WidgetAppearanceSettings) => new InstallationWidgetAppearanceRevision(settings), inject: [WIDGET_APPEARANCE_SETTINGS] },
    {
      provide: PRODUCT_WIDGET_APPEARANCES,
      useFactory: (products: Model<ProductDoc>, groups: Model<ProductGroupDoc>, tenants: TenantContext): ProductWidgetAppearances =>
        new MongoProductWidgetAppearances(new TenantScopedCollection(products, tenants), new TenantScopedCollection(groups, tenants)),
      inject: [PRODUCT_MODEL, PRODUCT_GROUP_MODEL, TENANT_CONTEXT],
    },
    // Implemented by the ticketing context (its `TicketStoreModule`): a signature file an unsent reply shows is not purged yet (decision D3).
    { provide: SIGNATURE_FILES_IN_USE_READER, useExisting: TICKET_SIGNATURE_FILES_IN_USE_READER },
    {
      provide: PRODUCT_REPOSITORY,
      // The product and its entry in the global directory (ADR-0030 §3), written in one unit of work.
      useFactory: (model: Model<ProductDoc>, writer: AggregateWriter, tenants: TenantContext, directory: GlobalDirectory) => new MongoProductRepository(new TenantScopedCollection(model, tenants), writer, directory),
      inject: [PRODUCT_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT, GLOBAL_DIRECTORY],
    },
    {
      provide: TEAM_REPOSITORY,
      useFactory: (model: Model<TeamDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoTeamRepository(new TenantScopedCollection(model, tenants), writer),
      inject: [TEAM_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
    },
    // Implemented by the ticketing context (its `TicketStoreModule`): a help desk that owns tickets cannot change level (ADR-0025).
    { provide: TEAM_TICKET_OWNERSHIP_READER, useExisting: TICKET_TEAM_OWNERSHIP_READER },
    // Implemented by the ticketing context (its `TicketStoreModule`): a topic some ticket has is not deleted (ADR-0115). The quick replies and the rules that name
    // a topic come from their store modules (`TOPIC_CANNED_RESPONSE_REFERENCES`, `TOPIC_ARTICLE_REFERENCES`, `TOPIC_AUTOMATION_RULE_REFERENCES`).
    { provide: TOPIC_TICKET_USAGE_READER, useExisting: TICKET_TOPIC_USAGE_READER },
    { provide: TEAM_MEMBERSHIP_DIRECTORY, useFactory: (teams: TeamRepository) => new TeamMembershipDirectory(teams), inject: [TEAM_REPOSITORY] },
    // ADR-0116 §13: the current members of a group, for the destinations of a ticket that entered through it (ticketing's move and split, and their list).
    {
      provide: GROUP_MEMBERSHIP_DIRECTORY,
      useFactory: (model: Model<ProductGroupDoc>, tenants: TenantContext) => new MongoGroupMembershipDirectory(new TenantScopedCollection(model, tenants)),
      inject: [PRODUCT_GROUP_MODEL, TENANT_CONTEXT],
    },
    { provide: PRODUCT_EXISTENCE_DIRECTORY, useFactory: (products: ProductRepository) => new ProductExistenceDirectory(products), inject: [PRODUCT_REPOSITORY] },
    {
      provide: CUSTOMER_IDENTITY_DIRECTORY,
      useFactory: (products: ProductRepository, directory: GlobalDirectory, tenants: TenantResolver, groups: ProductGroupRepository) =>
        new CustomerIdentityDirectory(products, directory, tenants, { groups, origins: directory, tenants }),
      inject: [PRODUCT_REPOSITORY, GLOBAL_DIRECTORY, TENANT_RESOLVER, PRODUCT_GROUP_REPOSITORY],
    },
    { provide: ProductCreationPolicy, useFactory: () => new ProductCreationPolicy() },
    { provide: TeamAdministrationPolicy, useFactory: () => new TeamAdministrationPolicy() },
    {
      provide: CreateProduct,
      useFactory: (
        products: ProductRepository,
        catalogs: StatusCatalogRepository,
        workflows: WorkflowRepository,
        teams: TeamRepository,
        owners: ProductOwnerGrant,
        policy: ProductCreationPolicy,
        uow: UnitOfWork,
        contexts: DomainContextFactory,
      ) => new CreateProduct(products, catalogs, workflows, teams, owners, policy, uow, contexts),
      inject: [PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, WORKFLOW_REPOSITORY, TEAM_REPOSITORY, PRODUCT_OWNER_GRANT, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: CreateTeam,
      useFactory: (products: ProductRepository, teams: TeamRepository, policy: TeamAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new CreateTeam(products, teams, policy, uow, contexts),
      inject: [PRODUCT_REPOSITORY, TEAM_REPOSITORY, TeamAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ChangeTeamLevel,
      useFactory: (teams: TeamRepository, ownership: TeamTicketOwnershipReader, policy: TeamAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new ChangeTeamLevel(teams, ownership, policy, uow, contexts),
      inject: [TEAM_REPOSITORY, TEAM_TICKET_OWNERSHIP_READER, TeamAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RenameProduct,
      useFactory: (products: ProductRepository, uow: UnitOfWork, contexts: DomainContextFactory) => new RenameProduct(products, new ProductRenamePolicy(), uow, contexts),
      inject: [PRODUCT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: DeactivateProduct,
      useFactory: (products: ProductRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new DeactivateProduct(products, policy, uow, contexts),
      inject: [PRODUCT_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ReactivateProduct,
      useFactory: (products: ProductRepository, policy: ProductCreationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new ReactivateProduct(products, policy, uow, contexts),
      inject: [PRODUCT_REPOSITORY, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RenameTeam,
      useFactory: (teams: TeamRepository, policy: TeamAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RenameTeam(teams, policy, uow, contexts),
      inject: [TEAM_REPOSITORY, TeamAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: AddTeamMember,
      useFactory: (teams: TeamRepository, agents: AgentProductAccessQuery, policy: TeamAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) =>
        new AddTeamMember(teams, agents, policy, uow, contexts),
      inject: [TEAM_REPOSITORY, AGENT_PRODUCT_ACCESS, TeamAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RemoveTeamMember,
      useFactory: (teams: TeamRepository, policy: TeamAdministrationPolicy, uow: UnitOfWork, contexts: DomainContextFactory) => new RemoveTeamMember(teams, policy, uow, contexts),
      inject: [TEAM_REPOSITORY, TeamAdministrationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RemoveAgentFromProductTeams,
      useFactory: (teams: TeamRepository, agents: AgentProductAccessQuery, uow: UnitOfWork, contexts: DomainContextFactory) => new RemoveAgentFromProductTeams(teams, agents, uow, contexts),
      inject: [TEAM_REPOSITORY, AGENT_PRODUCT_ACCESS, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ProductReadiness,
      useFactory: (products: ProductRepository, teams: TeamRepository) => new ProductReadiness(products, teams),
      inject: [PRODUCT_REPOSITORY, TEAM_REPOSITORY],
    },
    ...PRODUCT_CONFIGURATION_PROVIDERS,
    ...CUSTOM_FIELD_PROVIDERS,
    ...PRODUCT_READ_PROVIDERS,
    // What the ticketing context asks of this one (ports in `ticketing/application/ports`): readiness, topics, status categories, team members.
    {
      provide: TICKET_INTAKE_DIRECTORY,
      useFactory: (readiness: ProductReadiness, products: ProductRepository, catalogs: StatusCatalogRepository, workflows: WorkflowRepository) =>
        new ProductsIntakeDirectory(readiness, products, catalogs, workflows),
      inject: [ProductReadiness, PRODUCT_REPOSITORY, STATUS_CATALOG_REPOSITORY, WORKFLOW_REPOSITORY],
    },
    { provide: TICKET_TOPIC_DIRECTORY, useFactory: (trees: TopicTreeRepository) => new ProductsTopicDirectory(trees), inject: [TOPIC_TREE_REPOSITORY] },
    // ADR-0118 §3-§5: the form of a ticket from the catalog and the topic tree; ticketing only knows its own port.
    {
      provide: TICKET_CUSTOM_FIELD_FORM_DIRECTORY,
      useFactory: (catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, organizations: OrganizationCustomFieldCatalogRepository) => new ProductsCustomFieldFormDirectory(catalogs, trees, organizations),
      inject: [CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY],
    },
    // ADR-0118 §8 over ADR-0044: which origins a product's or a group's widget allows; ticketing only knows its own port.
    {
      provide: TICKET_WIDGET_ORIGIN_DIRECTORY,
      useFactory: (products: ProductRepository, groups: ProductGroupRepository) => new ProductsWidgetOriginDirectory(products, groups),
      inject: [PRODUCT_REPOSITORY, PRODUCT_GROUP_REPOSITORY],
    },
    // ADR-0115 §4: whether a product was deactivated, asked by ReceiveEmail (its mail goes to triage without joining its tickets).
    { provide: TICKET_PRODUCT_ACTIVITY_DIRECTORY, useFactory: (products: ProductRepository) => new ProductsActivityDirectory(products), inject: [PRODUCT_REPOSITORY] },
    // ADR-0110 §2: whether a product receives internal requests, asked by OpenInternalRequest.
    { provide: TICKET_INTERNAL_REQUEST_TARGET_DIRECTORY, useFactory: (products: ProductRepository) => new ProductsInternalRequestTargetDirectory(products), inject: [PRODUCT_REPOSITORY] },
    { provide: TICKET_TAG_DIRECTORY, useFactory: (catalogs: TagCatalogRepository) => new ProductsTagDirectory(catalogs), inject: [TAG_CATALOG_REPOSITORY] },
    { provide: TICKET_COMPANY_TAG_DIRECTORY, useFactory: (assignments: CompanyTagAssignments) => new ProductsCompanyTagDirectory(assignments), inject: [COMPANY_TAG_ASSIGNMENTS] },
    { provide: TICKET_STATUS_DIRECTORY, useFactory: (catalogs: StatusCatalogRepository) => new ProductsStatusDirectory(catalogs), inject: [STATUS_CATALOG_REPOSITORY] },
    // ADR-0161 §5: every status with its category and name, for the ticket list's order by status.
    { provide: TICKET_STATUS_BOARD_DIRECTORY, useFactory: (catalogs: StatusCatalogRepository) => new ProductsStatusBoardDirectory(catalogs), inject: [STATUS_CATALOG_REPOSITORY] },
    { provide: TICKET_TEAM_DIRECTORY, useFactory: (teams: TeamRepository) => new ProductsTeamDirectory(teams), inject: [TEAM_REPOSITORY] },
    { provide: ESCALATION_TEAM_DIRECTORY, useFactory: (teams: TeamRepository) => new ProductsEscalationTeamDirectory(teams), inject: [TEAM_REPOSITORY] },
    // ADR-0080: what the quick replies ask of products (a team's product, level and name, the topics of a product, a product's name).
    { provide: CANNED_RESPONSE_TEAM_DIRECTORY, useFactory: (teams: TeamRepository) => new ProductsCannedResponseTeamDirectory(teams), inject: [TEAM_REPOSITORY] },
    { provide: CANNED_RESPONSE_TOPIC_DIRECTORY, useFactory: (trees: TopicTreeRepository) => new ProductsCannedResponseTopicDirectory(trees), inject: [TOPIC_TREE_REPOSITORY] },
    { provide: CANNED_RESPONSE_PRODUCT_DIRECTORY, useFactory: (products: ProductRepository) => new ProductsCannedResponseProductDirectory(products), inject: [PRODUCT_REPOSITORY] },
    // ADR-0170 §9: the names of the products somebody opens in Dojo, maybe without a role in Desk.
    // ADR-0173 §3: the widgets a component of Shirase can be seen in.
    {
      provide: BULLETINS_WIDGET_DIRECTORY,
      useFactory: (products: ProductReader, groups: ProductGroupRepository) => new ProductsBulletinsWidgetDirectory(products, groups),
      inject: [PRODUCT_READER, PRODUCT_GROUP_REPOSITORY],
    },
    // ADR-0173 §5: the names of the products of the tickets linked to a bulletin.
    { provide: BULLETIN_PRODUCTS, useFactory: (products: ProductReader) => new ProductsBulletinsProductNames(products), inject: [PRODUCT_READER] },
    { provide: KNOWLEDGE_PRODUCT_DIRECTORY, useFactory: (products: ProductReader) => new ProductsKnowledgeProductDirectory(products), inject: [PRODUCT_READER] },
    // ADR-0176 §1: the product or the group a portal of the academy is of.
    {
      provide: ACADEMY_PORTAL_LOOKS,
      useFactory: (appearances: GetPublicWidgetAppearance, api: ConfigType<typeof apiPublicUrlConfig>) => new ProductsAcademyPortalLooks(appearances, new WidgetLogoUrls(api.publicUrl)),
      inject: [GetPublicWidgetAppearance, apiPublicUrlConfig.KEY],
    },
    { provide: ACADEMY_PORTAL_OWNERS, useFactory: (products: ProductRepository, groups: ProductGroupRepository) => new ProductsAcademyPortalOwners(products, groups), inject: [PRODUCT_REPOSITORY, PRODUCT_GROUP_REPOSITORY] },
    // ADR-0170 §2, §4: of which product a request is offered articles, and of which ones a customer reads the academy.
    {
      provide: KNOWLEDGE_CUSTOMER_SOURCE,
      useFactory: (source: CustomerProductSource, groups: ProductGroupRepository, products: ProductRepository, trees: TopicTreeRepository) =>
        new ProductsKnowledgeCustomerSource(source, new CustomerAcademySource(groups, products, trees)),
      inject: [CustomerProductSource, PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY],
    },
    { provide: KNOWLEDGE_TOPIC_DIRECTORY, useFactory: (trees: TopicTreeRepository) => new ProductsKnowledgeTopicDirectory(trees), inject: [TOPIC_TREE_REPOSITORY] },
    // ADR-0085: what the automation rules ask of products (the topics, statuses and teams a rule names; ADR-0091 §5: the tags; ADR-0116 §14: the aliases).
    {
      provide: AUTOMATION_PRODUCT_DIRECTORY,
      useFactory: (
        trees: TopicTreeRepository,
        catalogs: StatusCatalogRepository,
        teams: TeamRepository,
        products: ProductRepository,
        reader: ProductReader,
        tags: TagCatalogRepository,
        groups: ProductGroupRepository,
        customFields: CustomFieldCatalogRepository,
        organizations: OrganizationCustomFieldCatalogRepository,
        workflows: WorkflowRepository,
      ) => new ProductsAutomationDirectory(trees, catalogs, teams, products, reader, tags, groups, customFields, organizations, workflows),
      inject: [
        TOPIC_TREE_REPOSITORY,
        STATUS_CATALOG_REPOSITORY,
        TEAM_REPOSITORY,
        PRODUCT_REPOSITORY,
        PRODUCT_READER,
        TAG_CATALOG_REPOSITORY,
        PRODUCT_GROUP_REPOSITORY,
        CUSTOM_FIELD_CATALOG_REPOSITORY,
        ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
        WORKFLOW_REPOSITORY,
      ],
    },
    // ADR-0085 §9: the acknowledgement and escalation notice a product's pre-created notice rules start from.
    { provide: AUTOMATION_PRODUCT_NOTICES, useExisting: AUTOMATION_PRODUCT_DIRECTORY },
    { provide: AUTOMATION_PRODUCT_LIST, useExisting: AUTOMATION_PRODUCT_DIRECTORY },
    {
      provide: TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY,
      useFactory: (appearances: GetPublicWidgetAppearance, config: ConfigType<typeof apiPublicUrlConfig>, sla: ProductSlaReader) =>
        new ProductsPublicPageAppearanceDirectory(appearances, new WidgetLogoUrls(config.publicUrl), sla),
      inject: [GetPublicWidgetAppearance, apiPublicUrlConfig.KEY, PRODUCT_SLA_READER],
    },
    // ADR-0170 §7, §8: the logo of a certificate in the widget and, in its public page, the same one from the address of that page, which loads nothing from another.
    { provide: KNOWLEDGE_APPEARANCE_DIRECTORY, useExisting: TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY },
    {
      provide: KNOWLEDGE_PUBLIC_PAGE_APPEARANCE_DIRECTORY,
      useFactory: (appearances: GetPublicWidgetAppearance, customers: ConfigType<typeof customerPublicUrlConfig>, api: ConfigType<typeof apiPublicUrlConfig>, sla: ProductSlaReader) =>
        new ProductsPublicPageAppearanceDirectory(appearances, new WidgetLogoUrls(customers.url ?? api.publicUrl), sla),
      inject: [GetPublicWidgetAppearance, customerPublicUrlConfig.KEY, apiPublicUrlConfig.KEY, PRODUCT_SLA_READER],
    },
    // ADR-0173 §8: the status pages answer at that same address.
    {
      provide: STATUS_PAGE_APPEARANCE,
      useFactory: (organization: OrganizationWidgetAppearanceReader, customers: ConfigType<typeof customerPublicUrlConfig>, api: ConfigType<typeof apiPublicUrlConfig>) =>
        new ProductsStatusPageAppearanceDirectory(organization, new WidgetLogoUrls(customers.url ?? api.publicUrl)),
      inject: [ORGANIZATION_WIDGET_APPEARANCE_READER, customerPublicUrlConfig.KEY, apiPublicUrlConfig.KEY],
    },
    { provide: KNOWLEDGE_CALENDAR, useFactory: (sla: ProductSlaReader) => new ProductsKnowledgeCalendar(sla), inject: [PRODUCT_SLA_READER] },
    { provide: TICKET_REPLY_SETTINGS_DIRECTORY, useFactory: (products: ProductRepository) => new ProductsReplySettingsDirectory(products), inject: [PRODUCT_REPOSITORY] },
    ...SLA_POLICY_PROVIDERS, // ADR-0060: the policies, the assignments of companies and the SLA readers (`PRODUCT_SLA_READER`, `PRODUCT_POLICY_SLA_READER`)
    {
      provide: TICKET_WORKFLOW_DIRECTORY,
      useFactory: (workflows: WorkflowRepository, catalogs: StatusCatalogRepository) => new ProductsWorkflowDirectory(workflows, catalogs),
      inject: [WORKFLOW_REPOSITORY, STATUS_CATALOG_REPOSITORY],
    },
    // ADR-0142: the current version of the workflow and what each status is for a pass of tickets to it, asked by ticketing.
    {
      provide: TICKET_WORKFLOW_MIGRATION_DIRECTORY,
      useFactory: (workflows: WorkflowRepository, catalogs: StatusCatalogRepository) => new ProductsWorkflowMigrationDirectory(workflows, catalogs),
      inject: [WORKFLOW_REPOSITORY, STATUS_CATALOG_REPOSITORY],
    },
    // ADR-0018: the products a ticket in triage can be classified into, asked by ticketing.
    {
      provide: TICKET_TRIAGE_DIRECTORY,
      useFactory: (products: ProductReader, readiness: ProductReadiness) => new ProductsTriageDirectory(products, readiness),
      inject: [PRODUCT_READER, ProductReadiness],
    },
    ...PRODUCT_DELETION_PROVIDERS, // ADR-0115 §3: deleting a product and reading its usages
    ...WIDGET_LOGO_PROVIDERS, // ADR-0107 §21: the logos of both levels, their store and their public read
    ...PRODUCT_GROUP_PROVIDERS, // ADR-0116: the product groups, their repository and their administration
    ProductsEventRegistration,
    ProductsHandlerRegistration,
    {
      provide: FinishInformationRequestedRollout,
      useFactory: (model: Model<StatusCatalogDoc>, tenants: TenantContext, ids: IdGenerator) =>
        new FinishInformationRequestedRollout({ catalogs: new MongoInformationRequestedBackfill(new TenantScopedCollection(model, tenants), ids) }),
      inject: [STATUS_CATALOG_MODEL, TENANT_CONTEXT, ID_GENERATOR],
    },
    ProductsTaskRegistration,
  ],
  exports: [
    ...CUSTOM_FIELD_EXPORTS,
    PRODUCT_READER, // ADR-0120 §5: the names of the products a unification may come from
    GetPublicWidgetAppearance,
    ...WIDGET_LOGO_EXPORTS,
    ...PRODUCT_DELETION_EXPORTS,
    TICKET_STATUS_BOARD_DIRECTORY,
    CreateProduct, CreateTeam, ChangeTeamLevel, AddTeamMember, RemoveTeamMember, ProductReadiness, RenameProduct, RenameTeam, DeactivateProduct, ReactivateProduct,
    TEAM_MEMBERSHIP_DIRECTORY, PRODUCT_EXISTENCE_DIRECTORY, GROUP_MEMBERSHIP_DIRECTORY, CUSTOMER_IDENTITY_DIRECTORY, PRODUCT_REPOSITORY, TEAM_REPOSITORY, SIGNATURE_ATTACHMENT_REPOSITORY, SIGNATURE_FILE_EXPIRY_PREVIEW, SIGNATURE_FILES_IN_USE_READER, PRODUCT_WIDGET_APPEARANCES,
    TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY, TICKET_INTAKE_DIRECTORY, TICKET_PRODUCT_ACTIVITY_DIRECTORY, TICKET_TOPIC_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TICKET_WIDGET_ORIGIN_DIRECTORY, TICKET_ALIAS_DIRECTORY, TICKET_INTERNAL_REQUEST_TARGET_DIRECTORY, TICKET_TAG_DIRECTORY, TICKET_COMPANY_TAG_DIRECTORY, TICKET_STATUS_DIRECTORY, TICKET_TEAM_DIRECTORY, ESCALATION_TEAM_DIRECTORY, TICKET_WORKFLOW_DIRECTORY, TICKET_WORKFLOW_MIGRATION_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY, PRODUCT_SLA_READER,
    ...PRODUCT_CONFIGURATION_EXPORTS,
    ...PRODUCT_READ_EXPORTS,
    ...SLA_POLICY_EXPORTS,
    TICKET_TRIAGE_DIRECTORY,
    CANNED_RESPONSE_TEAM_DIRECTORY, CANNED_RESPONSE_TOPIC_DIRECTORY, CANNED_RESPONSE_PRODUCT_DIRECTORY,
    BULLETIN_PRODUCTS, BULLETINS_WIDGET_DIRECTORY, STATUS_PAGE_APPEARANCE,
    ACADEMY_PORTAL_LOOKS, ACADEMY_PORTAL_OWNERS, KNOWLEDGE_PRODUCT_DIRECTORY, KNOWLEDGE_TOPIC_DIRECTORY, KNOWLEDGE_CUSTOMER_SOURCE, KNOWLEDGE_APPEARANCE_DIRECTORY, KNOWLEDGE_PUBLIC_PAGE_APPEARANCE_DIRECTORY, KNOWLEDGE_CALENDAR,
    AUTOMATION_PRODUCT_DIRECTORY, AUTOMATION_PRODUCT_NOTICES, AUTOMATION_PRODUCT_LIST,
    PRODUCT_GROUP_REPOSITORY, ...PRODUCT_GROUP_USE_CASES,
  ],
})
export class ProductsModule {}
