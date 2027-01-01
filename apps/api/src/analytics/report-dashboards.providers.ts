import type { Provider } from '@nestjs/common';
import { DirectoryEscalationNames } from '../escalations/infrastructure/escalation-names.js';
import { TICKET_LIST_AGENT_NAMES } from '../identity/infrastructure/ticket-list-agent-names.js';
import type { ProductSlaReader } from '../products/application/ports/product-sla.reader.js';
import type { CustomFieldCatalogRepository } from '../products/domain/custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../products/domain/organization-custom-field-catalog.repository.js';
import type { ProductGroupRepository } from '../products/domain/product-group.repository.js';
import type { ProductRepository } from '../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../products/domain/status-catalog.repository.js';
import type { TagCatalogRepository } from '../products/domain/tag-catalog.repository.js';
import type { TeamRepository } from '../products/domain/team.repository.js';
import type { TopicTreeRepository } from '../products/domain/topic-tree.repository.js';
import {
  CUSTOM_FIELD_CATALOG_REPOSITORY,
  ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY,
  PRODUCT_GROUP_REPOSITORY,
  PRODUCT_REPOSITORY,
  PRODUCT_SLA_READER,
  STATUS_CATALOG_REPOSITORY,
  TAG_CATALOG_REPOSITORY,
  TEAM_REPOSITORY,
  TOPIC_TREE_REPOSITORY,
} from '../products/products.tokens.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import type { AgentNamesDirectory } from '../ticketing/application/ports/agent.directory.js';
import {
  ORGANIZATION_REPORT_DASHBOARD_REPOSITORY,
  REPORT_COMPANY_NAMES,
  REPORT_DASHBOARD_REPOSITORY,
  REPORT_DASHBOARD_SEEDS,
  REPORT_ESCALATIONS_READER,
  REPORT_TICKETS_READER,
  TICKET_DEPENDENCY_FACT_STORE,
  TICKET_STATUS_FACT_STORE,
} from './analytics.tokens.js';
import { GetOrganizationReportCardResult, ListOrganizationReportCardTickets, PreviewOrganizationReportCard } from './application/organization-report-card-results.js';
import type { OrganizationReportCardResultsDeps } from './application/organization-report-card-results.js';
import { CreateOrganizationReportDashboard, DeleteOrganizationReportDashboard, UpdateOrganizationReportDashboard } from './application/organization-report-dashboard-administration.js';
import type { OrganizationReportDashboardAdministrationDeps } from './application/organization-report-dashboard-administration.js';
import { GetOrganizationReportDashboard, ListOrganizationReportDashboards } from './application/organization-report-dashboard-reading.js';
import type { ReportCompanyNames } from './application/ports/report-company-names.js';
import type { ReportEscalationsReader } from './application/ports/report-escalations.reader.js';
import type { ReportTicketsReader } from './application/ports/report-tickets.reader.js';
import type { TicketDependencyFactStore } from './application/ports/ticket-dependency-fact.store.js';
import type { TicketStatusFactStore } from './application/ports/ticket-status-fact.store.js';
import { ReportCalculator } from './application/report-calculator.js';
import { GetReportCardResult, ListReportCardTickets, PreviewReportCard } from './application/report-card-results.js';
import type { ReportCardResultsDeps } from './application/report-card-results.js';
import { CreateReportDashboard, DeleteReportDashboard, UpdateReportDashboard } from './application/report-dashboard-administration.js';
import type { ReportDashboardAdministrationDeps } from './application/report-dashboard-administration.js';
import { ReportDashboardPolicy } from './application/report-dashboard.policy.js';
import { GetReportDashboard, ListReportDashboards } from './application/report-dashboard-reading.js';
import { SeedInitialReportDashboard } from './application/seed-initial-report-dashboard.js';
import type { OrganizationReportDashboardRepository } from './domain/organization-report-dashboard.repository.js';
import type { ReportDashboardSeeds } from './domain/initial-report-dashboard.js';
import type { ReportDashboardRepository } from './domain/report-dashboard.repository.js';
import { ProductCalendarReaderOverSla } from './infrastructure/products/product-calendar.reader.js';
import { RepositoryProductNameReader } from './infrastructure/products/repository-product-name.reader.js';
import { RepositoryReportCatalogReader } from './infrastructure/products/repository-report-catalog.reader.js';
import { RepositoryResolutionCatalogReader } from './infrastructure/products/repository-resolution-catalog.reader.js';
import { ProductsStatusNamesReader } from './infrastructure/products/status-names.reader.js';

/** What the use cases of the dashboards share: private to this file. */
const DEFINITIONS = Symbol('ReportDashboardDefinitions');
const RESULTS = Symbol('ReportCardResults');
const CATALOG = Symbol('ReportCatalog');
const ORGANIZATION_DEFINITIONS = Symbol('OrganizationReportDashboardDefinitions');
const ORGANIZATION_RESULTS = Symbol('OrganizationReportCardResults');

/** ADR-0192: the report dashboards of a product and the ones of several (§8), their results and the one every product starts with. The names come from the contexts that own them. */
export const REPORT_DASHBOARD_PROVIDERS: Provider[] = [
  ReportDashboardPolicy,
  {
    provide: DEFINITIONS,
    useFactory: (dashboards: ReportDashboardRepository, policy: ReportDashboardPolicy, products: ProductRepository, unitOfWork: UnitOfWork, contexts: DomainContextFactory): ReportDashboardAdministrationDeps => ({
      dashboards,
      policy,
      products: new RepositoryProductNameReader(products),
      unitOfWork,
      contexts,
    }),
    inject: [REPORT_DASHBOARD_REPOSITORY, ReportDashboardPolicy, PRODUCT_REPOSITORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
  },
  ...[ListReportDashboards, GetReportDashboard, CreateReportDashboard, UpdateReportDashboard, DeleteReportDashboard].map(
    (UseCase): Provider => ({ provide: UseCase, useFactory: (deps: ReportDashboardAdministrationDeps) => new UseCase(deps), inject: [DEFINITIONS] }),
  ),
  {
    provide: SeedInitialReportDashboard,
    useFactory: ({ dashboards, products, unitOfWork, contexts }: ReportDashboardAdministrationDeps, seeds: ReportDashboardSeeds) => new SeedInitialReportDashboard({ dashboards, seeds, products, unitOfWork, contexts }),
    inject: [DEFINITIONS, REPORT_DASHBOARD_SEEDS],
  },
  {
    provide: CATALOG,
    useFactory: (
      statuses: StatusCatalogRepository,
      tags: TagCatalogRepository,
      topics: TopicTreeRepository,
      products: ProductRepository,
      agents: AgentNamesDirectory,
      companies: ReportCompanyNames,
      teams: TeamRepository,
      fields: CustomFieldCatalogRepository,
      organization: OrganizationCustomFieldCatalogRepository,
      groups: ProductGroupRepository,
    ) =>
      new RepositoryReportCatalogReader({
        statuses: new ProductsStatusNamesReader(statuses),
        catalog: new RepositoryResolutionCatalogReader(tags, topics),
        products: new RepositoryProductNameReader(products),
        agents,
        companies,
        teams: new DirectoryEscalationNames(teams, agents),
        fields,
        organization,
        groups,
      }),
    inject: [
      STATUS_CATALOG_REPOSITORY, TAG_CATALOG_REPOSITORY, TOPIC_TREE_REPOSITORY, PRODUCT_REPOSITORY, TICKET_LIST_AGENT_NAMES, REPORT_COMPANY_NAMES, TEAM_REPOSITORY, CUSTOM_FIELD_CATALOG_REPOSITORY,
      ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY, PRODUCT_GROUP_REPOSITORY,
    ],
  },
  {
    provide: RESULTS,
    useFactory: (
      { dashboards, policy }: ReportDashboardAdministrationDeps,
      catalog: RepositoryReportCatalogReader,
      statuses: TicketStatusFactStore,
      requests: TicketDependencyFactStore,
      tickets: ReportTicketsReader,
      escalations: ReportEscalationsReader,
      sla: ProductSlaReader,
      clock: Clock,
    ): ReportCardResultsDeps => ({
      dashboards,
      policy,
      catalog,
      calculator: new ReportCalculator({ statuses, requests, tickets, escalations, catalog, calendars: new ProductCalendarReaderOverSla(sla), clock }),
    }),
    inject: [DEFINITIONS, CATALOG, TICKET_STATUS_FACT_STORE, TICKET_DEPENDENCY_FACT_STORE, REPORT_TICKETS_READER, REPORT_ESCALATIONS_READER, PRODUCT_SLA_READER, CLOCK],
  },
  ...[GetReportCardResult, PreviewReportCard, ListReportCardTickets].map((UseCase): Provider => ({ provide: UseCase, useFactory: (deps: ReportCardResultsDeps) => new UseCase(deps), inject: [RESULTS] })),
  {
    provide: ORGANIZATION_DEFINITIONS,
    useFactory: (shared: ReportDashboardAdministrationDeps, dashboards: OrganizationReportDashboardRepository): OrganizationReportDashboardAdministrationDeps => ({ ...shared, dashboards }),
    inject: [DEFINITIONS, ORGANIZATION_REPORT_DASHBOARD_REPOSITORY],
  },
  ...[ListOrganizationReportDashboards, GetOrganizationReportDashboard, CreateOrganizationReportDashboard, UpdateOrganizationReportDashboard, DeleteOrganizationReportDashboard].map(
    (UseCase): Provider => ({ provide: UseCase, useFactory: (deps: OrganizationReportDashboardAdministrationDeps) => new UseCase(deps), inject: [ORGANIZATION_DEFINITIONS] }),
  ),
  {
    provide: ORGANIZATION_RESULTS,
    useFactory: (shared: ReportCardResultsDeps, dashboards: OrganizationReportDashboardRepository): OrganizationReportCardResultsDeps => ({ ...shared, dashboards }),
    inject: [RESULTS, ORGANIZATION_REPORT_DASHBOARD_REPOSITORY],
  },
  ...[GetOrganizationReportCardResult, PreviewOrganizationReportCard, ListOrganizationReportCardTickets].map(
    (UseCase): Provider => ({ provide: UseCase, useFactory: (deps: OrganizationReportCardResultsDeps) => new UseCase(deps), inject: [ORGANIZATION_RESULTS] }),
  ),
];
