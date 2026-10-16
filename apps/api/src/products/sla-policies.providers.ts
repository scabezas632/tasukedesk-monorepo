import type { Provider } from '@nestjs/common';
import type { Model } from 'mongoose';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import type { CompanySlaAssignments } from './application/ports/company-sla-assignments.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import { CreateSlaPolicy, DeleteSlaPolicy, ListSlaPolicies, SetDefaultSlaPolicy, UpdateSlaPolicy } from './application/sla-policies.js';
import type { ProductRepository } from './domain/product.repository.js';
import { CompanySlaAssignmentSchema } from './infrastructure/persistence/company-sla-assignment.schema.js';
import type { CompanySlaAssignmentDoc } from './infrastructure/persistence/company-sla-assignment.schema.js';
import { MongoCompanySlaAssignments } from './infrastructure/persistence/mongo-company-sla-assignments.js';
import { ProductsSlaReader } from './infrastructure/product-sla.directory.js';
import { COMPANY_SLA_ASSIGNMENT_MODEL, COMPANY_SLA_ASSIGNMENTS, PRODUCT_POLICY_SLA_READER, PRODUCT_REPOSITORY, PRODUCT_SLA_READER } from './products.tokens.js';

const WRITE = [PRODUCT_REPOSITORY, ProductConfigurationPolicy, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY];
type Write = [ProductRepository, ProductConfigurationPolicy, UnitOfWork, DomainContextFactory];

/**
 * What the products module provides for the SLA policies of ADR-0060: the assignments of companies (their own collection: companies are many), the use cases on the
 * policies (the PRODUCT_ADMIN writes, the members read) and the SLA readers of the clocks. The use cases that need the company registry are bound in `ProductsHttpModule`.
 */
export const SLA_POLICY_PROVIDERS: Provider[] = [
  { provide: COMPANY_SLA_ASSIGNMENT_MODEL, useFactory: (models: TenantModels) => models.model<CompanySlaAssignmentDoc>('CompanySlaAssignment', CompanySlaAssignmentSchema), inject: [TENANT_MODELS] },
  {
    provide: COMPANY_SLA_ASSIGNMENTS,
    useFactory: (model: Model<CompanySlaAssignmentDoc>, tenants: TenantContext, ids: IdGenerator) => new MongoCompanySlaAssignments(new TenantScopedCollection(model, tenants), ids),
    inject: [COMPANY_SLA_ASSIGNMENT_MODEL, TENANT_CONTEXT, ID_GENERATOR],
  },
  { provide: PRODUCT_SLA_READER, useFactory: (products: ProductRepository, assignments: CompanySlaAssignments) => new ProductsSlaReader(products, assignments), inject: [PRODUCT_REPOSITORY, COMPANY_SLA_ASSIGNMENTS] },
  { provide: PRODUCT_POLICY_SLA_READER, useExisting: PRODUCT_SLA_READER },
  { provide: CreateSlaPolicy, useFactory: (...deps: Write) => new CreateSlaPolicy(...deps), inject: WRITE },
  { provide: UpdateSlaPolicy, useFactory: (...deps: Write) => new UpdateSlaPolicy(...deps), inject: WRITE },
  { provide: DeleteSlaPolicy, useFactory: (...deps: Write) => new DeleteSlaPolicy(...deps), inject: WRITE },
  { provide: SetDefaultSlaPolicy, useFactory: (...deps: Write) => new SetDefaultSlaPolicy(...deps), inject: WRITE },
  { provide: ListSlaPolicies, useFactory: (products: ProductRepository) => new ListSlaPolicies(products, new ProductReadPolicy()), inject: [PRODUCT_REPOSITORY] },
];

export const SLA_POLICY_EXPORTS = [COMPANY_SLA_ASSIGNMENTS, PRODUCT_POLICY_SLA_READER, CreateSlaPolicy, UpdateSlaPolicy, DeleteSlaPolicy, SetDefaultSlaPolicy, ListSlaPolicies];
