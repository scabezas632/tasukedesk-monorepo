import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { NotifyAgents } from '../notifications/application/notify-agents.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { EscalationNotificationsHandler } from './infrastructure/messaging/escalation-notifications.handler.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { SharedModule } from '../shared/shared.module.js';
import { DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ProductsModule } from '../products/products.module.js';
import { ESCALATION_TEAM_DIRECTORY, PRODUCT_SLA_READER } from '../products/products.tokens.js';
import type { ProductSlaReader } from '../products/application/ports/product-sla.reader.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { EscalationSlaKeeper } from './application/escalation-sla-keeper.js';
import { ProductLevelSlaTermsDirectory } from './infrastructure/sla/product-level-sla-terms.directory.js';
import { SyncTicketWithEscalations } from '../ticketing/application/sync-ticket-with-escalations.js';
import { TicketEscalationDigests } from '../ticketing/infrastructure/ticket-escalation-digests.js';
import type { TicketDoc } from '../ticketing/infrastructure/persistence/ticket.schema.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { TICKET_MODEL } from '../ticketing/ticketing.tokens.js';
import { EscalateTicket } from './application/escalate-ticket.js';
import { AddEscalationNote, ProvideEscalationInformation, RedirectEscalation, RequestEscalationInformation, ResolveEscalation, ReturnEscalation, TakeEscalation } from './application/escalation-actions.js';
import type { EscalationDeps } from './application/escalation-deps.js';
import { EscalationPolicy } from './application/escalation.policy.js';
import { GetEscalation, ListMyHelpDeskEscalations, ListTeamEscalations, ListTicketEscalations } from './application/escalation-queries.js';
import { ListTickets } from '../ticketing/application/list-tickets.js';
import { MyEscalationsController } from './infrastructure/http/my-escalations.controller.js';
import { ListTicketsHelpDeskTickets } from './infrastructure/list-tickets-help-desk-tickets.js';
import type { EscalatedTickets } from './application/ports/escalated-tickets.js';
import type { EscalationTeamDirectory } from './application/ports/escalation-team.directory.js';
import { EscalationStoreModule } from './escalation-store.module.js';
import { ESCALATED_TICKETS, ESCALATION_REPOSITORY } from './escalations.tokens.js';
import { EscalationsController } from './infrastructure/http/escalations.controller.js';
import { TicketEscalationsController } from './infrastructure/http/ticket-escalations.controller.js';
import type { MongoEscalationRepository } from './infrastructure/persistence/mongo-escalation.repository.js';

const ESCALATION_DEPS = Symbol('EscalationDeps');

/** Registers the consumers of the escalations' events before the dispatcher starts: the personal notices of the team an escalation reaches (SP-17). */
@Injectable()
class EscalationHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(NotifyAgents) private readonly notify: NotifyAgents,
    @Inject(ESCALATION_TEAM_DIRECTORY) private readonly teams: EscalationTeamDirectory,
  ) {}

  onModuleInit(): void {
    this.registry.register(new EscalationNotificationsHandler(this.notify, this.teams));
  }
}

/** Every use case and query of the context is built from the same dependencies. */
const useCase = <T>(type: new (deps: EscalationDeps) => T) => ({ provide: type, useFactory: (deps: EscalationDeps) => new type(deps), inject: [ESCALATION_DEPS] });

/**
 * Escalations context (docs/03, docs/04, ADR-0003, ADR-0004, ADR-0019, ADR-0055): the Escalation aggregate, its use cases and its HTTP API. It asks ticketing for
 * the ticket an actor sees and for the ticket's synchronization (`SyncTicketWithEscalations`, bound to the `EscalatedTickets` port: the same methods), and
 * products for the target team. Ticketing reads the escalations back through `EscalationStoreModule`, which is how the two avoid a module cycle.
 */
@Module({
  imports: [MongoModule, EventingModule, SharedModule, EscalationStoreModule, TicketStoreModule, TicketingModule, ProductsModule, NotificationsModule, IdentityModule], // IdentityModule: the agent guard
  controllers: [TicketEscalationsController, EscalationsController, MyEscalationsController],
  providers: [
    { provide: ESCALATED_TICKETS, useFactory: (sync: SyncTicketWithEscalations): EscalatedTickets => sync, inject: [SyncTicketWithEscalations] },
    {
      provide: ESCALATION_DEPS,
      useFactory: (
        store: MongoEscalationRepository,
        tickets: EscalatedTickets,
        teams: EscalationTeamDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        ticketModel: Model<TicketDoc>,
        tenants: TenantContext,
        slas: ProductSlaReader,
      ): EscalationDeps => {
        const ticketDigests = new TicketEscalationDigests(new TenantScopedCollection(ticketModel, tenants));
        const levelSla = new EscalationSlaKeeper({ terms: new ProductLevelSlaTermsDirectory(slas), tickets: ticketDigests, logger: new NestAppLogger(EscalationSlaKeeper.name) });
        return { escalations: store, queue: store, tickets, ticketDigests, teams, policy: new EscalationPolicy(), unitOfWork, contexts, levelSla };
      },
      inject: [ESCALATION_REPOSITORY, ESCALATED_TICKETS, ESCALATION_TEAM_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, TICKET_MODEL, TENANT_CONTEXT, PRODUCT_SLA_READER],
    },
    useCase(EscalateTicket),
    useCase(TakeEscalation),
    useCase(RequestEscalationInformation),
    useCase(ProvideEscalationInformation),
    useCase(ResolveEscalation),
    useCase(ReturnEscalation),
    useCase(RedirectEscalation),
    useCase(AddEscalationNote),
    useCase(GetEscalation),
    useCase(ListTicketEscalations),
    useCase(ListTeamEscalations),
    {
      provide: ListMyHelpDeskEscalations,
      useFactory: (deps: EscalationDeps, tickets: ListTickets) => new ListMyHelpDeskEscalations(deps, new ListTicketsHelpDeskTickets(tickets)),
      inject: [ESCALATION_DEPS, ListTickets],
    },
    EscalationHandlerRegistration,
  ],
  exports: [EscalateTicket, TakeEscalation, RequestEscalationInformation, ProvideEscalationInformation, ResolveEscalation, ReturnEscalation, RedirectEscalation, AddEscalationNote, GetEscalation, ListTicketEscalations],
})
export class EscalationsModule {}
