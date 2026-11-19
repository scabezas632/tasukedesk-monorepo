import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { DeleteProduct } from './application/delete-product.js';
import type { DeleteProductReferences } from './application/delete-product.js';
import { GetProductUsages } from './application/get-product-usages.js';
import type { ProductDataErasers } from './application/ports/product-data-eraser.js';
import type { ProductEscalationUsageReader } from './application/ports/product-escalation-usage.reader.js';
import type { ProductMemberReader } from './application/ports/product-member.reader.js';
import type { ProductTicketUsageReader } from './application/ports/product-ticket-usage.reader.js';
import type { TeamReader } from './application/ports/team.reader.js';
import { ProductCreationPolicy } from './application/product-creation.policy.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { ProductGroupRepository } from './domain/product-group.repository.js';
import type { ProductsOwnCollections } from './infrastructure/persistence/products-product-eraser.js';
import type { CompanySlaAssignmentDoc } from './infrastructure/persistence/company-sla-assignment.schema.js';
import type { CompanyTagAssignmentDoc } from './infrastructure/persistence/company-tag-assignment.schema.js';
import type { ProductDoc } from './infrastructure/persistence/product.schema.js';
import type { SignatureAttachmentDoc } from './infrastructure/persistence/signature-attachment.schema.js';
import type { StatusCatalogDoc } from './infrastructure/persistence/status-catalog.schema.js';
import type { TagCatalogDoc } from './infrastructure/persistence/tag-catalog.schema.js';
import type { TeamDoc } from './infrastructure/persistence/team.schema.js';
import type { TopicTreeDoc } from './infrastructure/persistence/topic-tree.schema.js';
import type { CustomFieldCatalogDoc } from './infrastructure/persistence/custom-field-catalog.schema.js';
import type { WorkflowCanvasLayoutDoc } from './infrastructure/persistence/workflow-canvas-layout.schema.js';
import type { WorkflowDoc } from './infrastructure/persistence/workflow.schema.js';
import {
  COMPANY_SLA_ASSIGNMENT_MODEL,
  COMPANY_TAG_ASSIGNMENT_MODEL,
  PRODUCT_DATA_ERASERS,
  PRODUCT_GROUP_REPOSITORY,
  PRODUCT_ESCALATION_USAGE_READER,
  PRODUCT_MEMBER_READER,
  PRODUCT_MODEL,
  PRODUCT_REPOSITORY,
  PRODUCT_TICKET_USAGE_READER,
  PRODUCTS_OWN_COLLECTIONS,
  SIGNATURE_ATTACHMENT_MODEL,
  STATUS_CATALOG_MODEL,
  TAG_CATALOG_MODEL,
  TEAM_MODEL,
  TEAM_READER,
  TOPIC_TREE_MODEL,
  CUSTOM_FIELD_CATALOG_MODEL,
  WORKFLOW_CANVAS_LAYOUT_MODEL,
  WORKFLOW_MODEL,
} from './products.tokens.js';

const REFERENCES = [PRODUCT_TICKET_USAGE_READER, PRODUCT_ESCALATION_USAGE_READER, TEAM_READER, PRODUCT_DATA_ERASERS, PRODUCT_GROUP_REPOSITORY];
const referencesOf = (tickets: ProductTicketUsageReader, escalations: ProductEscalationUsageReader, teams: TeamReader, erasers: ProductDataErasers, groups: ProductGroupRepository): DeleteProductReferences => ({
  tickets,
  escalations,
  teams,
  erasers,
  groups,
});

/**
 * ADR-0115 §3: deleting a product and reading its usages. The tickets come from ticketing (`TicketStoreModule`), the escalations from escalations
 * (`EscalationStoreModule`), the agents with a role from identity (`AgentStoreModule`) and every context's data from the erasers each registers in
 * `ProductErasureModule`. The products context's own collections are handed to `ProductsHttpModule`, which registers their eraser next to the signature file store.
 */
export const PRODUCT_DELETION_PROVIDERS: readonly Provider[] = [
  {
    provide: DeleteProduct,
    useFactory: (
      products: ProductRepository,
      tickets: ProductTicketUsageReader,
      escalations: ProductEscalationUsageReader,
      teams: TeamReader,
      erasers: ProductDataErasers,
      groups: ProductGroupRepository,
      policy: ProductCreationPolicy,
      uow: UnitOfWork,
      contexts: DomainContextFactory,
    ) => new DeleteProduct(products, referencesOf(tickets, escalations, teams, erasers, groups), policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, ...REFERENCES, ProductCreationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: GetProductUsages,
    useFactory: (
      products: ProductRepository,
      tickets: ProductTicketUsageReader,
      escalations: ProductEscalationUsageReader,
      teams: TeamReader,
      erasers: ProductDataErasers,
      groups: ProductGroupRepository,
      members: ProductMemberReader,
      policy: ProductCreationPolicy,
    ) => new GetProductUsages(products, referencesOf(tickets, escalations, teams, erasers, groups), members, policy),
    inject: [PRODUCT_REPOSITORY, ...REFERENCES, PRODUCT_MEMBER_READER, ProductCreationPolicy],
  },
  {
    provide: PRODUCTS_OWN_COLLECTIONS,
    useFactory: (
      tenants: TenantContext,
      products: Model<ProductDoc>,
      teams: Model<TeamDoc>,
      statusCatalogs: Model<StatusCatalogDoc>,
      topicTrees: Model<TopicTreeDoc>,
      tagCatalogs: Model<TagCatalogDoc>,
      canvasLayouts: Model<WorkflowCanvasLayoutDoc>,
      workflows: Model<WorkflowDoc>,
      companySlaAssignments: Model<CompanySlaAssignmentDoc>,
      companyTags: Model<CompanyTagAssignmentDoc>,
      signatureAttachments: Model<SignatureAttachmentDoc>,
      customFieldCatalogs: Model<CustomFieldCatalogDoc>,
    ): ProductsOwnCollections => ({
      products: new TenantScopedCollection(products, tenants),
      teams: new TenantScopedCollection(teams, tenants),
      statusCatalogs: new TenantScopedCollection(statusCatalogs, tenants),
      topicTrees: new TenantScopedCollection(topicTrees, tenants),
      tagCatalogs: new TenantScopedCollection(tagCatalogs, tenants),
      canvasLayouts: new TenantScopedCollection(canvasLayouts, tenants),
      workflows: new TenantScopedCollection(workflows, tenants),
      companySlaAssignments: new TenantScopedCollection(companySlaAssignments, tenants),
      companyTags: new TenantScopedCollection(companyTags, tenants),
      signatureAttachments: new TenantScopedCollection(signatureAttachments, tenants),
      customFieldCatalogs: new TenantScopedCollection(customFieldCatalogs, tenants),
    }),
    inject: [TENANT_CONTEXT, PRODUCT_MODEL, TEAM_MODEL, STATUS_CATALOG_MODEL, TOPIC_TREE_MODEL, TAG_CATALOG_MODEL, WORKFLOW_CANVAS_LAYOUT_MODEL, WORKFLOW_MODEL, COMPANY_SLA_ASSIGNMENT_MODEL, COMPANY_TAG_ASSIGNMENT_MODEL, SIGNATURE_ATTACHMENT_MODEL, CUSTOM_FIELD_CATALOG_MODEL],
  },
];

export const PRODUCT_DELETION_EXPORTS = [DeleteProduct, GetProductUsages, PRODUCTS_OWN_COLLECTIONS];
