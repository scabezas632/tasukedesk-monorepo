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
import { GetCustomerForm, GetCustomFieldCatalog } from './application/custom-field-reads.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductMemberReadPolicy } from './application/product-member-read.policy.js';
import { ClearTopicFieldRule, SetTopicFieldRule } from './application/topic-field-rules.js';
import type { CustomFieldCatalogRepository } from './domain/custom-field-catalog.repository.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { ProductGroupRepository } from './domain/product-group.repository.js';
import type { TopicTreeRepository } from './domain/topic-tree.repository.js';
import { CustomFieldCatalogSchema } from './infrastructure/persistence/custom-field-catalog.schema.js';
import type { CustomFieldCatalogDoc } from './infrastructure/persistence/custom-field-catalog.schema.js';
import { MongoCustomFieldCatalogRepository } from './infrastructure/persistence/mongo-custom-field-catalog.repository.js';
import { MongoOrganizationCustomFieldCatalogRepository } from './infrastructure/persistence/mongo-organization-custom-field-catalog.repository.js';
import { OrganizationCustomFieldCatalogSchema } from './infrastructure/persistence/organization-custom-field-catalog.schema.js';
import type { OrganizationCustomFieldCatalogDoc } from './infrastructure/persistence/organization-custom-field-catalog.schema.js';
import {
  CUSTOM_FIELD_CATALOG_MODEL,
  CUSTOM_FIELD_CATALOG_REPOSITORY,
  ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL,
  ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
  PRODUCT_GROUP_REPOSITORY,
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
  // ADR-0120 §1: the organization's catalog, one document per tenant; its use cases come with the organization routes.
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
  ...[AddCustomField, ChangeCustomField, ReorderCustomFields, RestoreCustomField].map((useCase) => ({
    provide: useCase,
    useFactory: (products: ProductRepository, catalogs: CustomFieldCatalogRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) => new useCase(products, catalogs, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, ...COMMON],
  })),
  {
    provide: ArchiveCustomField,
    useFactory: (products: ProductRepository, catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new ArchiveCustomField(products, catalogs, trees, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, ...COMMON],
  },
  ...[SetTopicFieldRule, ClearTopicFieldRule].map((useCase) => ({
    provide: useCase,
    useFactory: (products: ProductRepository, catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, policy: Config['policy'], uow: Config['uow'], contexts: Config['contexts']) =>
      new useCase(products, catalogs, trees, policy, uow, contexts),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, ...COMMON],
  })),
  {
    provide: GetCustomFieldCatalog,
    useFactory: (products: ProductRepository, catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, policy: ProductMemberReadPolicy) => new GetCustomFieldCatalog(products, catalogs, trees, policy),
    inject: [PRODUCT_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, ProductMemberReadPolicy],
  },
  {
    provide: GetCustomerForm,
    useFactory: (catalogs: CustomFieldCatalogRepository, trees: TopicTreeRepository, groups: ProductGroupRepository, products: ProductRepository) => new GetCustomerForm(catalogs, trees, groups, products),
    inject: [CUSTOM_FIELD_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, PRODUCT_GROUP_REPOSITORY, PRODUCT_REPOSITORY],
  },
];

export const CUSTOM_FIELD_EXPORTS = [
  AddCustomField, ChangeCustomField, ReorderCustomFields, ArchiveCustomField, RestoreCustomField, SetTopicFieldRule, ClearTopicFieldRule, GetCustomFieldCatalog, GetCustomerForm,
  CUSTOM_FIELD_CATALOG_REPOSITORY, CUSTOM_FIELD_CATALOG_MODEL, ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL,
];
