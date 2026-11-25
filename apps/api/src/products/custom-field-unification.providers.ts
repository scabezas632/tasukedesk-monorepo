import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleInit, Provider } from '@nestjs/common';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { GetCustomFieldUnification, GetCustomFieldUnifications, RequestCustomFieldUnification } from './application/custom-field-unification-requests.js';
import { RunCustomFieldUnification } from './application/custom-field-unification-run.js';
import { OrganizationCustomFieldPolicy } from './application/organization-custom-field-administration.js';
import type { ProductReader } from './application/ports/product.reader.js';
import type { ProductRepository } from './domain/product.repository.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { CustomFieldUnificationAutomations, CustomFieldUnificationTickets } from './application/ports/custom-field-unification-stores.js';
import type { CustomFieldCatalogRepository } from './domain/custom-field-catalog.repository.js';
import type { CustomFieldUnificationRepository } from './domain/custom-field-unification.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from './domain/organization-custom-field-catalog.repository.js';
import type { TopicTreeRepository } from './domain/topic-tree.repository.js';
import { UnifyCustomFieldTaskHandler } from './infrastructure/unification/unify-custom-field.task-handler.js';
import {
  CUSTOM_FIELD_CATALOG_REPOSITORY,
  CUSTOM_FIELD_UNIFICATION_AUTOMATIONS,
  CUSTOM_FIELD_UNIFICATION_REPOSITORY,
  CUSTOM_FIELD_UNIFICATION_TICKETS,
  ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
  PRODUCT_READER,
  PRODUCT_REPOSITORY,
  TOPIC_TREE_REPOSITORY,
} from './products.tokens.js';

/** ADR-0120 §5 «Unificar»: registers the scheduler's handler of `products.unify-custom-field` before the runner starts (a late registration fails the boot). */
@Injectable()
export class CustomFieldUnificationTaskRegistration implements OnModuleInit {
  constructor(
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(RunCustomFieldUnification) private readonly run: RunCustomFieldUnification,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.tasks.register(new UnifyCustomFieldTaskHandler(this.run, this.clock));
  }
}

/**
 * The background work of a unification, built in `ProductsHttpModule`, which sees the scheduler and the stores of ticketing (`TicketStoreModule`) and automations
 * (`AutomationRuleStoreModule`) that implement its ports.
 */
export const CUSTOM_FIELD_UNIFICATION_PROVIDERS: readonly Provider[] = [
  {
    provide: RunCustomFieldUnification,
    useFactory: (
      unifications: CustomFieldUnificationRepository,
      catalogs: CustomFieldCatalogRepository,
      organizations: OrganizationCustomFieldCatalogRepository,
      trees: TopicTreeRepository,
      tickets: CustomFieldUnificationTickets,
      automations: CustomFieldUnificationAutomations,
      unitOfWork: UnitOfWork,
      contexts: DomainContextFactory,
    ) => new RunCustomFieldUnification({ unifications, catalogs, organizations, trees, tickets, automations, unitOfWork, contexts, logger: new NestAppLogger(RunCustomFieldUnification.name) }),
    inject: [
      CUSTOM_FIELD_UNIFICATION_REPOSITORY,
      CUSTOM_FIELD_CATALOG_REPOSITORY,
      ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
      TOPIC_TREE_REPOSITORY,
      CUSTOM_FIELD_UNIFICATION_TICKETS,
      CUSTOM_FIELD_UNIFICATION_AUTOMATIONS,
      UNIT_OF_WORK,
      DOMAIN_CONTEXT_FACTORY,
    ],
  },
  CustomFieldUnificationTaskRegistration,
  // The tenant admin's requests and reads (ADR-0120 §5, §6).
  {
    provide: RequestCustomFieldUnification,
    useFactory: (
      organizations: OrganizationCustomFieldCatalogRepository,
      catalogs: CustomFieldCatalogRepository,
      products: ProductRepository,
      unifications: CustomFieldUnificationRepository,
      tickets: CustomFieldUnificationTickets,
      scheduler: Scheduler,
      policy: OrganizationCustomFieldPolicy,
      unitOfWork: UnitOfWork,
      contexts: DomainContextFactory,
      clock: Clock,
    ) => new RequestCustomFieldUnification({ organizations, catalogs, products, unifications, tickets, scheduler, policy, unitOfWork, contexts, clock }),
    inject: [
      ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
      CUSTOM_FIELD_CATALOG_REPOSITORY,
      PRODUCT_REPOSITORY,
      CUSTOM_FIELD_UNIFICATION_REPOSITORY,
      CUSTOM_FIELD_UNIFICATION_TICKETS,
      SCHEDULER,
      OrganizationCustomFieldPolicy,
      UNIT_OF_WORK,
      DOMAIN_CONTEXT_FACTORY,
      CLOCK,
    ],
  },
  {
    provide: GetCustomFieldUnifications,
    useFactory: (
      organizations: OrganizationCustomFieldCatalogRepository,
      catalogs: CustomFieldCatalogRepository,
      unifications: CustomFieldUnificationRepository,
      tickets: CustomFieldUnificationTickets,
      policy: OrganizationCustomFieldPolicy,
      productNames: ProductReader,
    ) => new GetCustomFieldUnifications({ organizations, catalogs, unifications, tickets, policy, productNames }),
    inject: [ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY, CUSTOM_FIELD_UNIFICATION_REPOSITORY, CUSTOM_FIELD_UNIFICATION_TICKETS, OrganizationCustomFieldPolicy, PRODUCT_READER],
  },
  {
    provide: GetCustomFieldUnification,
    useFactory: (unifications: CustomFieldUnificationRepository, policy: OrganizationCustomFieldPolicy) => new GetCustomFieldUnification({ unifications, policy }),
    inject: [CUSTOM_FIELD_UNIFICATION_REPOSITORY, OrganizationCustomFieldPolicy],
  },
];
