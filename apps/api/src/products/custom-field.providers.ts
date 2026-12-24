import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import type { AggregateWriter } from '../shared/infrastructure/persistence/aggregate-writer.js';
import { AGGREGATE_WRITER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { AddCustomField, ArchiveCustomField, ChangeCustomField, ReorderCustomFields, RestoreCustomField } from './application/custom-field-administration.js';
import { AdoptOrganizationCustomField, AdoptOrganizationCustomFieldInProducts, StopUsingOrganizationCustomField } from './application/custom-field-adoption.js';
import { PromoteCustomFieldToOrganization } from './application/organization-custom-field-promotion.js';
import { GetCustomerForm, GetCustomFieldCatalog } from './application/custom-field-reads.js';
import { CustomerProductSource } from './application/customer-product-source.js';
import type { ArticleSuggestionSwitch } from './application/ports/article-suggestion-switch.js';
import {
  AddOrganizationCustomField,
  ArchiveOrganizationCustomField,
  ChangeOrganizationCustomField,
  GetOrganizationCustomFieldCatalog,
  OrganizationCustomFieldPolicy,
  RestoreOrganizationCustomField,
} from './application/organization-custom-field-administration.js';
import type { ProductReader } from './application/ports/product.reader.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductMemberReadPolicy } from './application/product-member-read.policy.js';
import { ClearTopicFieldRule, SetTopicFieldRule } from './application/topic-field-rules.js';
import type { CustomFieldCatalogRepository } from './domain/custom-field-catalog.repository.js';
import type { CustomFieldUnificationRepository } from './domain/custom-field-unification.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from './domain/organization-custom-field-catalog.repository.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { ProductGroupRepository } from './domain/product-group.repository.js';
import type { TopicTreeRepository } from './domain/topic-tree.repository.js';
import { CustomFieldCatalogSchema } from './infrastructure/persistence/custom-field-catalog.schema.js';
import type { CustomFieldCatalogDoc } from './infrastructure/persistence/custom-field-catalog.schema.js';
import { MongoCustomFieldCatalogRepository } from './infrastructure/persistence/mongo-custom-field-catalog.repository.js';
import { CustomFieldUnificationSchema } from './infrastructure/persistence/custom-field-unification.schema.js';
import type { CustomFieldUnificationDoc } from './infrastructure/persistence/custom-field-unification.schema.js';
import { MongoCustomFieldUnificationRepository } from './infrastructure/persistence/mongo-custom-field-unification.repository.js';
import { MongoOrganizationCustomFieldCatalogRepository } from './infrastructure/persistence/mongo-organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldCatalogSchema } from './infrastructure/persistence/organization-custom-field-catalog.schema.js';
import type { OrganizationCustomFieldCatalogDoc } from './infrastructure/persistence/organization-custom-field-catalog.schema.js';
import {
  ARTICLE_SUGGESTION_SWITCH,
  CUSTOM_FIELD_CATALOG_MODEL,
  CUSTOM_FIELD_CATALOG_REPOSITORY,
  CUSTOM_FIELD_UNIFICATION_MODEL,
  CUSTOM_FIELD_UNIFICATION_REPOSITORY,
  ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL,
  ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
  PRODUCT_GROUP_REPOSITORY,
  PRODUCT_READER,
  PRODUCT_REPOSITORY,
  TOPIC_TREE_REPOSITORY,
} from './products.tokens.js';

type Config = { policy: ProductConfigurationPolicy; uow: UnitOfWork; contexts: DomainContextFactory };
const COMMON = [ProductConfigurationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY];

/** ADR-0118 §2, §4, §10: the custom field catalog of a product, its topic rules and the customer's form, kept out of the module to keep it readable. */
export const CUSTOM_FIELD_PROVIDERS: readonly Provider[] = [
  { provide: CUSTOM_FIELD_CATALOG_MODEL, useFactory: (models: TenantModels) => models.model<CustomFieldCatalogDoc>('CustomFieldCatalog', CustomFieldCatalogSchema), inject: [TENANT_MODELS] },
  {
    provide: CUSTOM_FIELD_CATALOG_REPOSITORY,
    useFactory: (model: Model<CustomFieldCatalogDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoCustomFieldCatalogRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [CUSTOM_FIELD_CATALOG_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  // ADR-0120 §1: the organization's catalog, one document per tenant.
  {
    provide: ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL,
    useFactory: (models: TenantModels) => models.model<OrganizationCustomFieldCatalogDoc>('OrganizationCustomFieldCatalog', OrganizationCustomFieldCatalogSchema),
    inject: [TENANT_MODELS],
  },
  {
    provide: ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
    useFactory: (model: Model<OrganizationCustomFieldCatalogDoc>, writer: AggregateWriter, tenants: TenantContext) =>
      new MongoOrganizationCustomFieldCatalogRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  // ADR-0120 §5 «Unificar»: one document per unification asked.
  { provide: CUSTOM_FIELD_UNIFICATION_MODEL, useFactory: (models: TenantModels) => models.model<CustomFieldUnificationDoc>('CustomFieldUnification', CustomFieldUnificationSchema), inject: [TENANT_MODELS] },
  {
    provide: CUSTOM_FIELD_UNIFICATION_REPOSITORY,
    useFactory: (model: Model<CustomFieldUnificationDoc>, writer: AggregateWriter, tenants: TenantContext) => new MongoCustomFieldUnificationRepository(new TenantScopedCollection(model, tenants), writer),
    inject: [CUSTOM_FIELD_UNIFICATION_MODEL, AGGREGATE_WRITER, TENANT_CONTEXT],
  },
  // Every write on a product catalog reads the organization's definitions (ADR-0120 §2-§3) and drops the topic rules of a field it archives (ADR-0118 §4).
  ...[AddCustomField, ChangeCustomField, ReorderCustomFields, RestoreCustomField, ArchiveCustomField, AdoptOrganizationCustomField, StopUsingOrganizationCustomField, SetTopicFieldRule, ClearTopicFieldRule].map((useCase) => ({
    provide: useCase,
    useFactory: (
      products: ProductRepository,
      catalogs: CustomFieldCatalogRepository,
      organizations: OrganizationCustomFieldCatalogRepository,
      trees: TopicTreeRepository,
      policy: Config['policy'],
      uow: Config['uow'],
      contexts: Config['contexts'],
    ) => new useCase(products, catalogs, organizations, trees, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, ...COMMON],
  })),
  // ADR-0120 §1, §6, §7: the organization's catalog, kept by the tenant admin; its archive reaches the product catalogs and their topic trees.
  { provide: OrganizationCustomFieldPolicy, useFactory: () => new OrganizationCustomFieldPolicy() },
  ...[AddOrganizationCustomField, ChangeOrganizationCustomField, ArchiveOrganizationCustomField, RestoreOrganizationCustomField].map((useCase) => ({
    provide: useCase,
    useFactory: (
      organizations: OrganizationCustomFieldCatalogRepository,
      catalogs: CustomFieldCatalogRepository,
      trees: TopicTreeRepository,
      policy: OrganizationCustomFieldPolicy,
      uow: Config['uow'],
      contexts: Config['contexts'],
      unifications: CustomFieldUnificationRepository,
    ) => new useCase(organizations, catalogs, trees, policy, uow, contexts, unifications),
    inject: [ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, OrganizationCustomFieldPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, CUSTOM_FIELD_UNIFICATION_REPOSITORY],
  })),
  {
    provide: GetOrganizationCustomFieldCatalog,
    useFactory: (organizations: OrganizationCustomFieldCatalogRepository, catalogs: CustomFieldCatalogRepository, products: ProductReader, policy: OrganizationCustomFieldPolicy) =>
      new GetOrganizationCustomFieldCatalog(organizations, catalogs, products, policy),
    inject: [ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, PRODUCT_READER, OrganizationCustomFieldPolicy],
  },
  {
    provide: AdoptOrganizationCustomFieldInProducts,
    useFactory: (
      products: ProductRepository,
      catalogs: CustomFieldCatalogRepository,
      organizations: OrganizationCustomFieldCatalogRepository,
      trees: TopicTreeRepository,
      policy: OrganizationCustomFieldPolicy,
      uow: Config['uow'],
      contexts: Config['contexts'],
    ) => new AdoptOrganizationCustomFieldInProducts(products, catalogs, organizations, trees, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, OrganizationCustomFieldPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: PromoteCustomFieldToOrganization,
    useFactory: (
      organizations: OrganizationCustomFieldCatalogRepository,
      products: ProductRepository,
      catalogs: CustomFieldCatalogRepository,
      trees: TopicTreeRepository,
      policy: OrganizationCustomFieldPolicy,
      uow: Config['uow'],
      contexts: Config['contexts'],
    ) => new PromoteCustomFieldToOrganization(organizations, products, catalogs, trees, policy, uow, contexts),
    inject: [ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, OrganizationCustomFieldPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  {
    provide: GetCustomFieldCatalog,
    useFactory: (products: ProductRepository, catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, policy: ProductMemberReadPolicy, organizations: OrganizationCustomFieldCatalogRepository) =>
      new GetCustomFieldCatalog(products, catalogs, trees, policy, organizations),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, ProductMemberReadPolicy, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY],
  },
  {
    provide: CustomerProductSource,
    useFactory: (groups: ProductGroupRepository, products: ProductRepository, trees: TopicTreeRepository) => new CustomerProductSource(groups, products, trees),
    inject: [PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY, TOPIC_TREE_REPOSITORY],
  },
  {
    provide: GetCustomerForm,
    useFactory: (catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, source: CustomerProductSource, organizations: OrganizationCustomFieldCatalogRepository, suggestions: ArticleSuggestionSwitch) =>
      new GetCustomerForm(catalogs, trees, source, organizations, suggestions),
    inject: [CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, CustomerProductSource, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, ARTICLE_SUGGESTION_SWITCH],
  },
];

export const CUSTOM_FIELD_EXPORTS = [
  AddCustomField, ChangeCustomField, ReorderCustomFields, ArchiveCustomField, RestoreCustomField, SetTopicFieldRule, ClearTopicFieldRule, GetCustomFieldCatalog, GetCustomerForm,
  AdoptOrganizationCustomField, StopUsingOrganizationCustomField, AdoptOrganizationCustomFieldInProducts, PromoteCustomFieldToOrganization,
  GetOrganizationCustomFieldCatalog, AddOrganizationCustomField, ChangeOrganizationCustomField, ArchiveOrganizationCustomField, RestoreOrganizationCustomField,
  CUSTOM_FIELD_CATALOG_REPOSITORY, CUSTOM_FIELD_CATALOG_MODEL, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL,
  CUSTOM_FIELD_UNIFICATION_REPOSITORY, CUSTOM_FIELD_UNIFICATION_MODEL, OrganizationCustomFieldPolicy,
];
