import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { COMPANY_REPOSITORY } from '../contacts/contacts.tokens.js';
import type { CompanyRepository } from '../contacts/domain/company.repository.js';
import { IdentityModule } from '../identity/identity.module.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SharedModule } from '../shared/shared.module.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { AssignCompanySlaPolicy, GetCompanySlaPolicies, ListCompanySlaAssignments } from './application/company-sla-policies.js';
import type { CompanySlaAssignments } from './application/ports/company-sla-assignments.js';
import type { SlaCompanyDirectory } from './application/ports/sla-company.directory.js';
import { ProductConfigurationPolicy } from './application/product-configuration.policy.js';
import { ProductReadPolicy } from './application/product-read.policy.js';
import type { ProductRepository } from './domain/product.repository.js';
import { ContactsSlaCompanyDirectory } from './infrastructure/contacts-sla-company.directory.js';
import { ProductsController } from './infrastructure/http/products.controller.js';
import { SlaPoliciesController } from './infrastructure/http/sla-policies.controller.js';
import { StatusesController } from './infrastructure/http/statuses.controller.js';
import { WorkflowsController } from './infrastructure/http/workflows.controller.js';
import { WorkflowCanvasController } from './infrastructure/http/workflow-canvas.controller.js';
import { MyTopicsController } from './infrastructure/http/my-topics.controller.js';
import { TopicsController } from './infrastructure/http/topics.controller.js';
import { TeamsController } from './infrastructure/http/teams.controller.js';
import { ProductsModule } from './products.module.js';
import { COMPANY_SLA_ASSIGNMENTS, PRODUCT_REPOSITORY, SLA_COMPANY_DIRECTORY } from './products.tokens.js';

/**
 * The HTTP side of the products context (ADR-0016): the controllers of the configuration API. They authenticate with the guards of the identity context, which imports
 * `ProductsModule` for its ports, so they live in a module of their own instead of in `ProductsModule` (that would be a cycle). For the same reason the use cases of the SLA
 * policies that name companies of the organization (ADR-0060 §3, §6) are built here: contacts imports `ProductsModule`, so only this module sees the company registry.
 */
@Module({
  imports: [IdentityModule, ProductsModule, AnalyticsModule, ContactsModule, MongoModule, SharedModule], // ContactsModule: the customer guard of `MyTopicsController` and the company registry
  controllers: [ProductsController, TeamsController, StatusesController, WorkflowsController, WorkflowCanvasController, TopicsController, MyTopicsController, SlaPoliciesController],
  providers: [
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
  ],
})
export class ProductsHttpModule {}
