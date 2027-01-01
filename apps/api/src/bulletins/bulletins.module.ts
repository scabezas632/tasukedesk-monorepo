import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit, Type, FactoryProvider } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import { ProductsModule } from '../products/products.module.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { ForgetAffected, ListAffectedCustomers, MarkAffected } from './application/affected-customers.js';
import type { ForgetAffectedDeps } from './application/affected-customers.js';
import { GetBulletin, ListBulletinCompanies, ListBulletins, ListPastBulletins } from './application/bulletin-reading.js';
import type { BulletinReadingDeps } from './application/bulletin-reading.js';
import { ChangeBulletin, ChangeBulletinDraft, CorrectBulletinUpdate, CreateBulletinDraft, DiscardBulletinDraft, PostBulletinUpdate, PublishBulletin } from './application/bulletin-writing.js';
import type { BulletinWritingDeps } from './application/bulletin-writing.js';
import { BulletinPolicy } from './application/bulletin.policy.js';
import { ListCustomerBulletins } from './application/customer-bulletins.js';
import { ForgetWidget } from './application/forget-widget.js';
import { GetServiceCatalog } from './application/get-service-catalog.js';
import type { ServiceCatalogReadingDeps } from './application/get-service-catalog.js';
import { JoinDrafts } from './application/joined-drafts.js';
import type { JoinDraftsDeps } from './application/joined-drafts.js';
import { RemindOfMaintenance } from './application/maintenance-reminders.js';
import type { AlertedIncidents } from './application/ports/alerted-incidents.js';
import type { BulletinAgentNames } from './application/ports/bulletin-agent-names.js';
import type { BulletinCompanies } from './application/ports/bulletin-companies.js';
import type { BulletinCustomers } from './application/ports/bulletin-customers.js';
import type { BulletinHelpDesk } from './application/ports/bulletin-help-desk.js';
import type { BulletinPublishers } from './application/ports/bulletin-publishers.js';
import type { BulletinProducts } from './application/ports/bulletin-products.js';
import type { BulletinTickets } from './application/ports/bulletin-tickets.js';
import type { BulletinReader } from './application/ports/bulletin.reader.js';
import type { BulletinNotifier } from './application/ports/bulletin.notifier.js';
import type { MonitoringAlerts } from './application/ports/monitoring-alerts.js';
import type { MonitoringConnectionReader } from './application/ports/monitoring-connection.reader.js';
import type { WidgetDirectory } from './application/ports/widget.directory.js';
import {
  CreateComponentGroup,
  CreateServiceComponent,
  DeleteComponentGroup,
  DeleteServiceComponent,
  ReorderComponentGroups,
  ReorderServiceComponents,
  UpdateComponentGroup,
  UpdateServiceComponent,
} from './application/service-catalog-administration.js';
import type { ServiceCatalogDeps } from './application/service-catalog-administration.js';
import { ServiceCatalogPolicy } from './application/service-catalog.policy.js';
import { IgnoreSuggestedComponent } from './application/suggested-components.js';
import { BulletinsStoreModule } from './bulletins-store.module.js';
import {
  BULLETIN_AGENT_NAMES,
  BULLETIN_COMPANIES,
  BULLETIN_CUSTOMERS,
  BULLETIN_DEPS,
  BULLETIN_HELP_DESK,
  BULLETIN_NOTIFIER,
  BULLETIN_PRODUCTS,
  BULLETIN_PUBLISHERS,
  BULLETIN_STORE,
  BULLETIN_TICKETS,
  BULLETINS_WIDGET_DIRECTORY,
  MONITORED_SERVICE_STORE,
  MONITORING_ALERT_STORE,
  MONITORING_CONNECTION_STORE,
  SERVICE_CATALOG_DEPS,
  SERVICE_CATALOG_REPOSITORY,
  STATUS_PAGES_REPOSITORY,
  TICKET_BULLETIN_DIRECTORY,
} from './bulletins.tokens.js';
import type { BulletinRepository } from './domain/bulletin.repository.js';
import type { MonitoredServiceRepository } from './domain/monitored-service.repository.js';
import type { ServiceCatalogRepository } from './domain/service-catalog.repository.js';
import type { StatusPagesRepository } from './domain/status-pages.repository.js';
import { BulletinsProductEraser } from './infrastructure/bulletins-product-eraser.js';
import { BulletinsController } from './infrastructure/http/bulletins.controller.js';
import { CustomerBulletinsController } from './infrastructure/http/customer-bulletins.controller.js';
import { ServiceComponentsController } from './infrastructure/http/service-components.controller.js';
import { ProductGroupDeletedHandler } from './infrastructure/messaging/product-group-deleted.handler.js';
import { BulletinsTaskRegistration } from './infrastructure/scheduling/bulletins-task-registration.js';
import { TicketingBulletinDirectory } from './infrastructure/ticketing-bulletin.directory.js';
import { PersonalDataHoldersModule, personDataSourceRegistration } from '../privacy/personal-data-holders.module.js';
import { BulletinPersonDataSource } from './infrastructure/persistence/bulletin-person-data-source.js';

type CatalogDeps = ServiceCatalogDeps & ServiceCatalogReadingDeps;
type BulletinDeps = BulletinWritingDeps & BulletinReadingDeps & JoinDraftsDeps & ForgetAffectedDeps;

const useCase = <T>(type: Type<T> & (new (deps: CatalogDeps) => T)): FactoryProvider<T> => ({ provide: type, useFactory: (deps: CatalogDeps) => new type(deps), inject: [SERVICE_CATALOG_DEPS] });
const bulletinUseCase = <T>(type: Type<T> & (new (deps: BulletinDeps) => T)): FactoryProvider<T> => ({ provide: type, useFactory: (deps: BulletinDeps) => new type(deps), inject: [BULLETIN_DEPS] });

/** ADR-0173 §3: a deleted product group takes its widget out of every visibility (a deleted product does it through its eraser). */
@Injectable()
class BulletinsHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(ForgetWidget) private readonly forget: ForgetWidget,
  ) {}

  onModuleInit(): void {
    this.registry.register(new ProductGroupDeletedHandler(this.forget));
  }
}

/** The bulletins context (ADR-0173), «Shirase» in the panel: Nest wiring only. What it asks of another context comes through a port that the module of that context binds. */
@Module({
  imports: [SharedModule, MongoModule, EventingModule, SchedulingModule, BulletinsStoreModule, ProductsModule, IdentityModule, ContactsModule, NotificationsModule, TicketStoreModule, ProductErasureModule, PersonalDataHoldersModule],
  controllers: [ServiceComponentsController, BulletinsController, CustomerBulletinsController],
  providers: [
    {
      provide: SERVICE_CATALOG_DEPS,
      useFactory: (catalogs: ServiceCatalogRepository, bulletins: BulletinRepository & BulletinReader, pages: StatusPagesRepository, widgets: WidgetDirectory, unitOfWork: UnitOfWork, contexts: DomainContextFactory): CatalogDeps => ({
        catalogs,
        bulletins,
        reader: bulletins,
        pages,
        widgets,
        policy: new ServiceCatalogPolicy(),
        unitOfWork,
        contexts,
      }),
      inject: [SERVICE_CATALOG_REPOSITORY, BULLETIN_STORE, STATUS_PAGES_REPOSITORY, BULLETINS_WIDGET_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: BULLETIN_DEPS,
      useFactory: (
        bulletins: BulletinRepository & BulletinReader & AlertedIncidents,
        alerts: MonitoringAlerts,
        services: MonitoredServiceRepository,
        connections: MonitoringConnectionReader,
        catalogs: ServiceCatalogRepository,
        pages: StatusPagesRepository,
        widgets: WidgetDirectory,
        agents: BulletinAgentNames,
        companies: BulletinCompanies,
        customers: BulletinCustomers,
        tickets: BulletinTickets,
        products: BulletinProducts,
        helpDesk: BulletinHelpDesk,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        scheduler: Scheduler,
        clock: Clock,
      ): BulletinDeps => ({
        ...{ bulletins, reader: bulletins, alerted: bulletins, alerts, services, connections },
        ...{ catalogs, pages, widgets, agents, companies, customers, tickets, products, helpDesk, policy: new BulletinPolicy(), unitOfWork, contexts, scheduler, clock },
      }),
      inject: [
        BULLETIN_STORE,
        MONITORING_ALERT_STORE,
        MONITORED_SERVICE_STORE,
        MONITORING_CONNECTION_STORE,
        SERVICE_CATALOG_REPOSITORY,
        STATUS_PAGES_REPOSITORY,
        BULLETINS_WIDGET_DIRECTORY,
        BULLETIN_AGENT_NAMES,
        BULLETIN_COMPANIES,
        BULLETIN_CUSTOMERS,
        BULLETIN_TICKETS,
        BULLETIN_PRODUCTS,
        BULLETIN_HELP_DESK,
        UNIT_OF_WORK,
        DOMAIN_CONTEXT_FACTORY,
        SCHEDULER,
        CLOCK,
      ],
    },
    ...[GetServiceCatalog, CreateComponentGroup, UpdateComponentGroup, DeleteComponentGroup, ReorderComponentGroups].map((type) => useCase<unknown>(type)),
    ...[CreateServiceComponent, UpdateServiceComponent, DeleteServiceComponent, ReorderServiceComponents, ForgetWidget].map((type) => useCase<unknown>(type)),
    ...[ListBulletins, ListPastBulletins, GetBulletin, CreateBulletinDraft, ChangeBulletinDraft, DiscardBulletinDraft, JoinDrafts].map((type) => bulletinUseCase<unknown>(type)),
    ...[PublishBulletin, PostBulletinUpdate, CorrectBulletinUpdate, ChangeBulletin, IgnoreSuggestedComponent, ListBulletinCompanies, ListAffectedCustomers, ForgetAffected].map((type) => bulletinUseCase<unknown>(type)),
    {
      provide: ListCustomerBulletins,
      useFactory: (reader: BulletinReader, catalogs: ServiceCatalogRepository, customers: BulletinCustomers, clock: Clock) => new ListCustomerBulletins({ reader, catalogs, customers, clock }),
      inject: [BULLETIN_STORE, SERVICE_CATALOG_REPOSITORY, BULLETIN_CUSTOMERS, CLOCK],
    },
    {
      provide: MarkAffected,
      useFactory: (bulletins: ListCustomerBulletins, customers: BulletinCustomers, clock: Clock) => new MarkAffected({ bulletins, customers, clock }),
      inject: [ListCustomerBulletins, BULLETIN_CUSTOMERS, CLOCK],
    },
    {
      provide: TICKET_BULLETIN_DIRECTORY,
      useFactory: (bulletins: BulletinRepository, shown: ListCustomerBulletins) => new TicketingBulletinDirectory(bulletins, shown, new NestAppLogger(TicketingBulletinDirectory.name)),
      inject: [BULLETIN_STORE, ListCustomerBulletins],
    },
    {
      provide: RemindOfMaintenance,
      useFactory: (bulletins: BulletinRepository, publishers: BulletinPublishers, notifier: BulletinNotifier) => new RemindOfMaintenance({ bulletins, publishers, notifier }),
      inject: [BULLETIN_STORE, BULLETIN_PUBLISHERS, BULLETIN_NOTIFIER],
    },
    BulletinsHandlerRegistration,
    BulletinsTaskRegistration,
    personDataSourceRegistration('bulletins', (customers: BulletinCustomers, reader: BulletinReader) => new BulletinPersonDataSource(customers, reader), [BULLETIN_CUSTOMERS, BULLETIN_STORE]),
    // ADR-0115 §3, ADR-0173 §3: a deleted product's widget leaves every visibility.
    productEraserRegistration('bulletins', (forget: ForgetWidget) => new BulletinsProductEraser(forget), [ForgetWidget]),
  ],
  exports: [TICKET_BULLETIN_DIRECTORY],
})
export class BulletinsModule {}
