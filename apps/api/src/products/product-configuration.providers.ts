import type { Provider } from '@nestjs/common';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import { AddStatus } from './application/add-status.js';
import { AddTopic } from './application/add-topic.js';
import { ArchiveStatus } from './application/archive-status.js';
import { ArchiveTopic } from './application/archive-topic.js';
import { DeleteTopic } from './application/delete-topic.js';
import type { DeleteTopicReferences } from './application/delete-topic.js';
import { GetTopicUsages } from './application/get-topic-usages.js';
import type { TeamReader } from './application/ports/team.reader.js';
import type { TopicAutomationRuleReferences } from './application/ports/topic-automation-rule-references.js';
import type { TopicArticleReferences } from './application/ports/topic-article-references.js';
import type { TopicCannedResponseReferences } from './application/ports/topic-canned-response-references.js';
import type { TopicTicketUsageReader } from './application/ports/topic-ticket-usage.reader.js';
import { MoveTopic } from './application/move-topic.js';
import { ConfigureCustomerIdentity } from './application/configure-customer-identity.js';
import { ConfigureReplySettings, GetReplySettings } from './application/reply-settings.js';
import { ConfigureAcknowledgement, GetAcknowledgement } from './application/acknowledgement-settings.js';
import { ConfigureEscalationNotice, GetEscalationNotice } from './application/escalation-notice-settings.js';
import { ConfigureSatisfactionSurvey, GetSatisfactionSurveySettings } from './application/satisfaction-survey-settings.js';
import { ConfigureInternalRequests, GetInternalRequestSettings } from './application/internal-request-settings.js';
import { ConfigureProductMcpActions, GetProductMcpActions, ProductMcpActionsSwitch } from './application/product-mcp-actions.js';
import type { McpActionsDelegation } from './application/ports/mcp-actions-delegation.js';
import { McpActionsDelegationSwitch } from '../installation/application/mcp-actions-delegation.js';
import { ConfigureProductMcpContent, GetProductMcpContent, ProductMcpContentSwitch } from './application/product-mcp-content.js';
import { ProductMcpContentPolicy } from './application/product-mcp-content.policy.js';
import type { McpContentDelegation } from './application/ports/mcp-content-delegation.js';
import { McpContentDelegationSwitch } from '../installation/application/mcp-content-delegation.js';
import { ConfigureTimeInStatusReport } from './application/configure-time-in-status-report.js';
import { GetTimeInStatusReportSettings } from './application/get-time-in-status-report-settings.js';
import { ConfigureProductBrand, GetProductBrand } from './application/product-brand.js';
import { ConfigureProductPublicPages, GetProductPublicPages } from './application/product-public-pages.js';
import { ConfigureProductWidgetAppearance, GetProductWidgetAppearance } from './application/product-widget-appearance.js';
import type { OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from './application/product-widget-appearance.js';
import { GetProductSla, UpdateProductSla } from './application/product-sla.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import { GetStatusCatalog } from './application/get-status-catalog.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductMemberReadPolicy } from './application/product-member-read.policy.js';
import { PublishWorkflowVersion } from './application/publish-workflow-version.js';
import { CheckWorkflowAutomations } from './application/check-workflow-automations.js';
import type { WorkflowAutomationRules } from './application/ports/workflow-automation-rules.js';
import { RenameStatus } from './application/rename-status.js';
import { RenameTopic } from './application/rename-topic.js';
import { ListTags } from './application/list-tags.js';
import { AddTag, ArchiveTag, RecolorTag, RenameTag, RestoreTag } from './application/tag-catalog-administration.js';
import { RestoreTopic } from './application/restore-topic.js';
import { SetDefaultNewStatus } from './application/set-default-new-status.js';
import { GetWorkflowCanvas } from './application/get-workflow-canvas.js';
import { MoveWorkflowCanvasNode } from './application/move-workflow-canvas-node.js';
import { StyleWorkflowCanvasEdge } from './application/style-workflow-canvas-edge.js';
import type { WorkflowCanvasLayoutRepository } from './domain/workflow-canvas-layout.repository.js';
import { MongoWorkflowCanvasLayoutRepository } from './infrastructure/persistence/mongo-workflow-canvas-layout.repository.js';
import { WorkflowCanvasLayoutSchema } from './infrastructure/persistence/workflow-canvas-layout.schema.js';
import type { WorkflowCanvasLayoutDoc } from './infrastructure/persistence/workflow-canvas-layout.schema.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { ProductGroupRepository } from './domain/product-group.repository.js';
import type { StatusCatalogRepository } from './domain/status-catalog.repository.js';
import type { TeamRepository } from './domain/team.repository.js';
import type { TagCatalogRepository } from './domain/tag-catalog.repository.js';
import type { TopicTreeRepository } from './domain/topic-tree.repository.js';
import type { WorkflowRepository } from './domain/workflow.repository.js';
import { MongoStatusCatalogRepository } from './infrastructure/persistence/mongo-status-catalog.repository.js';
import { CompanyTagAssignmentSchema } from './infrastructure/persistence/company-tag-assignment.schema.js';
import type { CompanyTagAssignmentDoc } from './infrastructure/persistence/company-tag-assignment.schema.js';
import { MongoCompanyTagAssignments } from './infrastructure/persistence/mongo-company-tag-assignments.js';
import { MongoTagCatalogRepository } from './infrastructure/persistence/mongo-tag-catalog.repository.js';
import { MongoTopicTreeRepository } from './infrastructure/persistence/mongo-topic-tree.repository.js';
import { MongoWorkflowRepository } from './infrastructure/persistence/mongo-workflow.repository.js';
import { StatusCatalogSchema } from './infrastructure/persistence/status-catalog.schema.js';
import type { StatusCatalogDoc } from './infrastructure/persistence/status-catalog.schema.js';
import { TagCatalogSchema } from './infrastructure/persistence/tag-catalog.schema.js';
import type { TagCatalogDoc } from './infrastructure/persistence/tag-catalog.schema.js';
import { TopicTreeSchema } from './infrastructure/persistence/topic-tree.schema.js';
import type { TopicTreeDoc } from './infrastructure/persistence/topic-tree.schema.js';
import { WorkflowSchema } from './infrastructure/persistence/workflow.schema.js';
import type { WorkflowDoc } from './infrastructure/persistence/workflow.schema.js';
import {
  COMPANY_TAG_ASSIGNMENT_MODEL,
  COMPANY_TAG_ASSIGNMENTS,
  MCP_CONTENT_DELEGATION,
  MCP_ACTIONS_DELEGATION,
  ORGANIZATION_WIDGET_APPEARANCE_READER,
  PRODUCT_GROUP_REPOSITORY,
  PRODUCT_REPOSITORY,
  WIDGET_APPEARANCE_REVISION,
  STATUS_CATALOG_MODEL,
  STATUS_CATALOG_REPOSITORY,
  TAG_CATALOG_MODEL,
  TAG_CATALOG_REPOSITORY,
  TEAM_READER,
  TEAM_REPOSITORY,
  TOPIC_AUTOMATION_RULE_REFERENCES,
  WORKFLOW_AUTOMATION_RULES,
  TOPIC_ARTICLE_REFERENCES,
  TOPIC_CANNED_RESPONSE_REFERENCES,
  TOPIC_TICKET_USAGE_READER,
  TOPIC_TREE_MODEL,
  TOPIC_TREE_REPOSITORY,
  WORKFLOW_CANVAS_LAYOUT_MODEL,
  WORKFLOW_CANVAS_LAYOUT_REPOSITORY,
  WORKFLOW_MODEL,
  WORKFLOW_REPOSITORY,
} from './products.tokens.js';

type Config = { policy: ProductConfigurationPolicy; uow: UnitOfWork; contexts: DomainContextFactory };
const COMMON = [ProductConfigurationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY];
const topicReferences = (tickets: TopicTicketUsageReader, cannedResponses: TopicCannedResponseReferences, articles: TopicArticleReferences, automationRules: TopicAutomationRuleReferences, groups: ProductGroupRepository): DeleteTopicReferences => ({
  tickets,
  cannedResponses,
  articles,
  automationRules,
  groups,
});

/** What the products module provides for the product's configuration (ADR-0020: statuses, workflow, topics; ADR-0023: the customer identity), kept out of the module to keep it readable. */
export const PRODUCT_CONFIGURATION_PROVIDERS: readonly Provider[] = [
  { provide: STATUS_CATALOG_MODEL, useFactory: (models: TenantModels) => models.model<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema), inject: [TENANT_MODELS] },
  { provide: WORKFLOW_MODEL, useFactory: (models: TenantModels) => models.model<WorkflowDoc>('Workflow', WorkflowSchema), inject: [TENANT_MODELS] },
  { provide: TOPIC_TREE_MODEL, useFactory: (models: TenantModels) => models.model<TopicTreeDoc>('TopicTree', TopicTreeSchema), inject: [TENANT_MODELS] },
  {
    provide: STATUS_CATALOG_REPOSITORY,
    useFactory: (model: Model<StatusCatalogDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoStatusCatalogRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [STATUS_CATALOG_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  {
    provide: WORKFLOW_REPOSITORY,
    useFactory: (model: Model<WorkflowDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoWorkflowRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [WORKFLOW_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  {
    provide: TOPIC_TREE_REPOSITORY,
    useFactory: (model: Model<TopicTreeDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoTopicTreeRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [TOPIC_TREE_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  { provide: ProductConfigurationPolicy, useFactory: () => new ProductConfigurationPolicy() },
  // ADR-0093: the canvas layout of the workflow, a presentation datum kept apart from the versions (no writer, no events).
  { provide: WORKFLOW_CANVAS_LAYOUT_MODEL, useFactory: (models: TenantModels) => models.model<WorkflowCanvasLayoutDoc>('WorkflowCanvasLayout', WorkflowCanvasLayoutSchema), inject: [TENANT_MODELS] },
  {
    provide: WORKFLOW_CANVAS_LAYOUT_REPOSITORY,
    useFactory: (model: Model<WorkflowCanvasLayoutDoc>, tenants: TenantContext) => new MongoWorkflowCanvasLayoutRepository(new TenantScopedCollection(model, tenants)),
    inject: [WORKFLOW_CANVAS_LAYOUT_MODEL, TENANT_CONTEXT],
  },
  {
    provide: GetWorkflowCanvas,
    useFactory: (catalogs: StatusCatalogRepository, layouts: WorkflowCanvasLayoutRepository, policy: ProductMemberReadPolicy) => new GetWorkflowCanvas(catalogs, layouts, policy),
    inject: [STATUS_CATALOG_REPOSITORY, WORKFLOW_CANVAS_LAYOUT_REPOSITORY, ProductMemberReadPolicy],
  },
  {
    provide: MoveWorkflowCanvasNode,
    useFactory: (catalogs: StatusCatalogRepository, layouts: WorkflowCanvasLayoutRepository, policy: ProductConfigurationPolicy) => new MoveWorkflowCanvasNode(catalogs, layouts, policy),
    inject: [STATUS_CATALOG_REPOSITORY, WORKFLOW_CANVAS_LAYOUT_REPOSITORY, ProductConfigurationPolicy],
  },
  {
    provide: StyleWorkflowCanvasEdge,
    useFactory: (catalogs: StatusCatalogRepository, layouts: WorkflowCanvasLayoutRepository, policy: ProductConfigurationPolicy) => new StyleWorkflowCanvasEdge(catalogs, layouts, policy),
    inject: [STATUS_CATALOG_REPOSITORY, WORKFLOW_CANVAS_LAYOUT_REPOSITORY, ProductConfigurationPolicy],
  },
  ...[AddStatus, RenameStatus, SetDefaultNewStatus].map((useCase) => ({
    provide: useCase,
    useFactory: (catalogs: StatusCatalogRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new useCase(catalogs, policy, uow, contexts),
    inject: [STATUS_CATALOG_REPOSITORY, ...COMMON],
  })),
  {
    provide: ArchiveStatus,
    useFactory: (catalogs: StatusCatalogRepository, workflows: WorkflowRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new ArchiveStatus(catalogs, workflows, policy, uow, contexts),
    inject: [STATUS_CATALOG_REPOSITORY, WORKFLOW_REPOSITORY, ...COMMON],
  },
  {
    provide: PublishWorkflowVersion,
    useFactory: (workflows: WorkflowRepository, catalogs: StatusCatalogRepository, teams: TeamRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new PublishWorkflowVersion(workflows, catalogs, teams, policy, uow, contexts),
    inject: [WORKFLOW_REPOSITORY, STATUS_CATALOG_REPOSITORY, TEAM_REPOSITORY, ...COMMON],
  },
  {
    provide: CheckWorkflowAutomations,
    useFactory: (workflows: WorkflowRepository, catalogs: StatusCatalogRepository, rules: WorkflowAutomationRules, policy: Config['policy'], contexts: Config['contexts']) =>
      new CheckWorkflowAutomations(workflows, catalogs, rules, policy, contexts),
    inject: [WORKFLOW_REPOSITORY, STATUS_CATALOG_REPOSITORY, WORKFLOW_AUTOMATION_RULES, ProductConfigurationPolicy, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: AddTopic,
    useFactory: (products: ProductRepository, trees: TopicTreeRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new AddTopic(products, trees, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY, ...COMMON],
  },
  {
    provide: GetStatusCatalog,
    useFactory: (catalogs: StatusCatalogRepository, policy: ProductMemberReadPolicy) => new GetStatusCatalog(catalogs, policy),
    inject: [STATUS_CATALOG_REPOSITORY, ProductMemberReadPolicy],
  },
  {
    provide: ConfigureCustomerIdentity,
    useFactory: (products: ProductRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new ConfigureCustomerIdentity(products, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...COMMON],
  },
  {
    provide: ConfigureReplySettings,
    useFactory: (products: ProductRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new ConfigureReplySettings(products, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...COMMON],
  },
  { provide: GetReplySettings, useFactory: (products: ProductRepository) => new GetReplySettings(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
  {
    provide: ConfigureAcknowledgement,
    useFactory: (products: ProductRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new ConfigureAcknowledgement(products, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...COMMON],
  },
  { provide: GetAcknowledgement, useFactory: (products: ProductRepository) => new GetAcknowledgement(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
  {
    provide: ConfigureEscalationNotice,
    useFactory: (products: ProductRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new ConfigureEscalationNotice(products, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...COMMON],
  },
  { provide: GetEscalationNotice, useFactory: (products: ProductRepository) => new GetEscalationNotice(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
  {
    provide: ConfigureSatisfactionSurvey,
    useFactory: (products: ProductRepository, topics: TopicTreeRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new ConfigureSatisfactionSurvey(products, topics, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY, ...COMMON],
  },
  { provide: GetSatisfactionSurveySettings, useFactory: (products: ProductRepository) => new GetSatisfactionSurveySettings(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
  // ADR-0110 §1: whether the product receives internal requests.
  {
    provide: ConfigureInternalRequests,
    useFactory: (products: ProductRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new ConfigureInternalRequests(products, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...COMMON],
  },
  { provide: GetInternalRequestSettings, useFactory: (products: ProductRepository) => new GetInternalRequestSettings(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
  // ADR-0104 §7: the MCP content switches of the product, with their own policy (the TENANT_ADMIN exception) and the organization's delegation flag.
  { provide: ProductMcpContentPolicy, useValue: new ProductMcpContentPolicy() },
  { provide: MCP_CONTENT_DELEGATION, useFactory: (delegation: McpContentDelegationSwitch): McpContentDelegation => delegation, inject: [McpContentDelegationSwitch] },
  {
    provide: ConfigureProductMcpContent,
    useFactory: (products: ProductRepository, policy: ProductMcpContentPolicy, delegation: McpContentDelegation, uow: Config['uow'], contexts: Config['contexts']) =>
      new ConfigureProductMcpContent(products, policy, delegation, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ProductMcpContentPolicy, MCP_CONTENT_DELEGATION, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: GetProductMcpContent,
    useFactory: (products: ProductRepository, policy: ProductMcpContentPolicy, delegation: McpContentDelegation) => new GetProductMcpContent(products, policy, delegation),
    inject: [PRODUCT_REPOSITORY, ProductMcpContentPolicy, MCP_CONTENT_DELEGATION],
  },
  { provide: ProductMcpContentSwitch, useFactory: (products: ProductRepository) => new ProductMcpContentSwitch(products), inject: [PRODUCT_REPOSITORY] },
  // ADR-0153 §5: the MCP actions switch of the product: the content's policy, with the delegation read from the mark of the actions.
  { provide: MCP_ACTIONS_DELEGATION, useFactory: (delegation: McpActionsDelegationSwitch): McpActionsDelegation => delegation, inject: [McpActionsDelegationSwitch] },
  {
    provide: ConfigureProductMcpActions,
    useFactory: (products: ProductRepository, policy: ProductMcpContentPolicy, delegation: McpActionsDelegation, uow: Config['uow'], contexts: Config['contexts']) =>
      new ConfigureProductMcpActions(products, policy, delegation, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ProductMcpContentPolicy, MCP_ACTIONS_DELEGATION, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: GetProductMcpActions,
    useFactory: (products: ProductRepository, policy: ProductMcpContentPolicy, delegation: McpActionsDelegation) => new GetProductMcpActions(products, policy, delegation),
    inject: [PRODUCT_REPOSITORY, ProductMcpContentPolicy, MCP_ACTIONS_DELEGATION],
  },
  { provide: ProductMcpActionsSwitch, useFactory: (products: ProductRepository) => new ProductMcpActionsSwitch(products), inject: [PRODUCT_REPOSITORY] },
  // ADR-0114 decision 12: the least role that reads the time in status report of the product.
  {
    provide: ConfigureTimeInStatusReport,
    useFactory: (products: ProductRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new ConfigureTimeInStatusReport(products, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...COMMON],
  },
  { provide: GetTimeInStatusReportSettings, useFactory: (products: ProductRepository) => new GetTimeInStatusReportSettings(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
  // ADR-0107 §17, §22: the product's widget appearance, resolved over the organization's (read through installation's store).
  {
    provide: ConfigureProductWidgetAppearance,
    useFactory: (products: ProductRepository, organization: OrganizationWidgetAppearanceReader, revision: WidgetAppearanceRevision, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new ConfigureProductWidgetAppearance(products, organization, revision, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER, WIDGET_APPEARANCE_REVISION, ...COMMON],
  },
  {
    provide: GetProductWidgetAppearance,
    useFactory: (products: ProductRepository, organization: OrganizationWidgetAppearanceReader) => new GetProductWidgetAppearance(products, organization, new ProductReadPolicy()),
    inject: [PRODUCT_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER],
  },
  // ADR-0163 §5: the product's options of its public pages, over the brand and the organization's.
  {
    provide: ConfigureProductPublicPages,
    useFactory: (products: ProductRepository, organization: OrganizationWidgetAppearanceReader, revision: WidgetAppearanceRevision, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new ConfigureProductPublicPages(products, organization, revision, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER, WIDGET_APPEARANCE_REVISION, ...COMMON],
  },
  {
    provide: GetProductPublicPages,
    useFactory: (products: ProductRepository, organization: OrganizationWidgetAppearanceReader) => new GetProductPublicPages(products, organization, new ProductReadPolicy()),
    inject: [PRODUCT_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER],
  },
  // ADR-0163 §1: the product's brand, over the organization's.
  {
    provide: ConfigureProductBrand,
    useFactory: (products: ProductRepository, organization: OrganizationWidgetAppearanceReader, revision: WidgetAppearanceRevision, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new ConfigureProductBrand(products, organization, revision, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER, WIDGET_APPEARANCE_REVISION, ...COMMON],
  },
  {
    provide: GetProductBrand,
    useFactory: (products: ProductRepository, organization: OrganizationWidgetAppearanceReader) => new GetProductBrand(products, organization, new ProductReadPolicy()),
    inject: [PRODUCT_REPOSITORY, ORGANIZATION_WIDGET_APPEARANCE_READER],
  },
  {
    provide: UpdateProductSla,
    useFactory: (products: ProductRepository, teams: TeamReader, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new UpdateProductSla(products, teams, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, TEAM_READER, ...COMMON],
  },
  { provide: GetProductSla, useFactory: (products: ProductRepository, teams: TeamReader) => new GetProductSla(products, teams, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY, TEAM_READER] },
  ...[RenameTopic, ArchiveTopic, MoveTopic, RestoreTopic].map((useCase) => ({
    provide: useCase,
    useFactory: (trees: TopicTreeRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new useCase(trees, policy, uow, contexts),
    inject: [TOPIC_TREE_REPOSITORY, ...COMMON],
  })),
  // ADR-0115 §2: a topic no ticket has is deleted, with its references in the other contexts (read and cleaned through the ports they bind).
  {
    provide: DeleteTopic,
    useFactory: (
      trees: TopicTreeRepository,
      products: ProductRepository,
      tickets: TopicTicketUsageReader,
      replies: TopicCannedResponseReferences,
      articles: TopicArticleReferences,
      rules: TopicAutomationRuleReferences,
      groups: ProductGroupRepository,
      policy: Config['policy'],
      uow: Config['uow'],
      contexts: Config['contexts'],
    ) => new DeleteTopic(trees, products, topicReferences(tickets, replies, articles, rules, groups), policy, uow, contexts),
    inject: [TOPIC_TREE_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TICKET_USAGE_READER, TOPIC_CANNED_RESPONSE_REFERENCES, TOPIC_ARTICLE_REFERENCES, TOPIC_AUTOMATION_RULE_REFERENCES, PRODUCT_GROUP_REPOSITORY, ...COMMON],
  },
  {
    provide: GetTopicUsages,
    useFactory: (
      trees: TopicTreeRepository,
      products: ProductRepository,
      tickets: TopicTicketUsageReader,
      replies: TopicCannedResponseReferences,
      articles: TopicArticleReferences,
      rules: TopicAutomationRuleReferences,
      groups: ProductGroupRepository,
      policy: Config['policy'],
    ) => new GetTopicUsages(trees, products, topicReferences(tickets, replies, articles, rules, groups), policy),
    inject: [TOPIC_TREE_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TICKET_USAGE_READER, TOPIC_CANNED_RESPONSE_REFERENCES, TOPIC_ARTICLE_REFERENCES, TOPIC_AUTOMATION_RULE_REFERENCES, PRODUCT_GROUP_REPOSITORY, ProductConfigurationPolicy],
  },
  // ADR-0091 §1: the tag catalog of a product, one document per product like the topic tree.
  { provide: TAG_CATALOG_MODEL, useFactory: (models: TenantModels) => models.model<TagCatalogDoc>('TagCatalog', TagCatalogSchema), inject: [TENANT_MODELS] },
  {
    provide: TAG_CATALOG_REPOSITORY,
    useFactory: (model: Model<TagCatalogDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoTagCatalogRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [TAG_CATALOG_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  {
    provide: AddTag,
    useFactory: (products: ProductRepository, catalogs: TagCatalogRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new AddTag(products, catalogs, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, TAG_CATALOG_REPOSITORY, ...COMMON],
  },
  ...[RenameTag, RecolorTag, ArchiveTag, RestoreTag].map((useCase) => ({
    provide: useCase,
    useFactory: (catalogs: TagCatalogRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new useCase(catalogs, policy, uow, contexts),
    inject: [TAG_CATALOG_REPOSITORY, ...COMMON],
  })),
  { provide: ListTags, useFactory: (catalogs: TagCatalogRepository, policy: ProductMemberReadPolicy) => new ListTags(catalogs, policy), inject: [TAG_CATALOG_REPOSITORY, ProductMemberReadPolicy] },
  // ADR-0091 §3: the tags of each company in a product, their own collection (companies are many), like the SLA policy assignments. The use cases that name companies of
  // the organization are bound in `ProductsHttpModule`, which sees the company registry.
  { provide: COMPANY_TAG_ASSIGNMENT_MODEL, useFactory: (models: TenantModels) => models.model<CompanyTagAssignmentDoc>('CompanyTagAssignment', CompanyTagAssignmentSchema), inject: [TENANT_MODELS] },
  {
    provide: COMPANY_TAG_ASSIGNMENTS,
    useFactory: (model: Model<CompanyTagAssignmentDoc>, tenants: TenantContext, ids: IdGenerator) => new MongoCompanyTagAssignments(new TenantScopedCollection(model, tenants), ids),
    inject: [COMPANY_TAG_ASSIGNMENT_MODEL, TENANT_CONTEXT, ID_GENERATOR],
  },
];

/** Exported for the admin endpoints of a later slice and for the ticketing slices, which read statuses, workflow versions and topics. */
export const PRODUCT_CONFIGURATION_EXPORTS = [
  AddStatus, RenameStatus, ArchiveStatus, SetDefaultNewStatus, PublishWorkflowVersion, CheckWorkflowAutomations, AddTopic, RenameTopic, ArchiveTopic, MoveTopic, RestoreTopic, DeleteTopic, GetTopicUsages, ConfigureCustomerIdentity, ConfigureReplySettings, GetReplySettings, ConfigureAcknowledgement, GetAcknowledgement, ConfigureEscalationNotice, GetEscalationNotice, ConfigureSatisfactionSurvey, GetSatisfactionSurveySettings, ConfigureInternalRequests, GetInternalRequestSettings, ConfigureTimeInStatusReport, GetTimeInStatusReportSettings, ConfigureProductWidgetAppearance, GetProductWidgetAppearance, ConfigureProductPublicPages, GetProductPublicPages, ConfigureProductBrand, GetProductBrand, UpdateProductSla, GetProductSla,
  ConfigureProductMcpContent, GetProductMcpContent, ProductMcpContentSwitch, ConfigureProductMcpActions, GetProductMcpActions, ProductMcpActionsSwitch,
  GetStatusCatalog, GetWorkflowCanvas, MoveWorkflowCanvasNode, StyleWorkflowCanvasEdge,
  AddTag, RenameTag, RecolorTag, ArchiveTag, RestoreTag, ListTags,
  STATUS_CATALOG_REPOSITORY, WORKFLOW_REPOSITORY, TOPIC_TREE_REPOSITORY, TAG_CATALOG_REPOSITORY, COMPANY_TAG_ASSIGNMENTS,
];
