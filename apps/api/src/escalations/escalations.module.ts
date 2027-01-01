import { Inject, Injectable, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { NotifyAgents } from '../notifications/application/notify-agents.js';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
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
import { AGENT_PRODUCT_ACCESS, ESCALATION_TEAM_DIRECTORY, PRODUCT_POLICY_SLA_READER, TEAM_REPOSITORY } from '../products/products.tokens.js';
import { RefreshEscalationQueueOrder } from './application/refresh-escalation-queue-order.js';
import { RepairEscalationQueueOrder } from './application/repair-escalation-queue-order.js';
import type { EscalationNames } from './application/ports/escalation-names.js';
import type { EscalationFirstTicketReader } from './application/ports/escalation-first-ticket-facts.js';
import { DirectoryEscalationNames } from './infrastructure/escalation-names.js';
import { EscalationQueueOrderHandler } from './infrastructure/messaging/escalation-queue-order.handler.js';
import { TicketEscalationFirstTicketReader } from '../ticketing/infrastructure/ticket-escalation-first-ticket.reader.js';
import { TICKET_LIST_AGENT_NAMES } from '../identity/infrastructure/ticket-list-agent-names.js';
import type { AgentNamesDirectory } from '../ticketing/application/ports/agent.directory.js';
import type { TeamRepository } from '../products/domain/team.repository.js';
import { CheckLevelSlaNotice } from './application/check-level-sla-notice.js';
import { LevelSlaNotices } from './application/level-sla-notices.js';
import { LevelSlaViews } from './application/level-sla-views.js';
import { LevelSlaNoticeTaskHandler } from './infrastructure/sla/level-sla-notice.task-handler.js';
import { RepairEscalationQueueOrderTaskHandler } from './infrastructure/sla/repair-escalation-queue-order.task-handler.js';
import type { ProductPolicySlaReader } from '../products/application/ports/product-sla.reader.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { EscalationSlaKeeper } from './application/escalation-sla-keeper.js';
import { RecalculateEscalationLevelSla, RecomputeLevelSlaDueInstants, RetargetEscalationLevelSlaForCompany } from './application/recompute-level-sla.js';
import { RELEASE_DEACTIVATED_AGENT_TASKS, ReleaseDeactivatedAgentEscalations } from './application/release-deactivated-agent-escalations.js';
import type { EscalationAgentAccess } from './application/ports/escalation-agent-access.js';
import { AgentDeactivatedWorkScheduler, AgentDowngradedWorkScheduler, DeactivatedAgentFollowUpTaskHandler, DeactivatedAgentTaskHandler } from '../shared/infrastructure/messaging/deactivated-agent-work.handlers.js';
import type { LevelSlaTermsDirectory } from './application/ports/level-sla-terms.directory.js';
import { ProductLevelSlaTermsDirectory } from './infrastructure/sla/product-level-sla-terms.directory.js';
import {
  LevelSlaCalendarHandler,
  LevelSlaCompanyHandler,
  LevelSlaPriorityHandler,
  RecomputeLevelSlaDueFollowUpTaskHandler,
  RecomputeLevelSlaDueTaskHandler,
} from './infrastructure/sla/level-sla-recompute.handlers.js';
import { SchedulingModule } from '../shared/infrastructure/scheduling/scheduling.module.js';
import { SCHEDULED_TASK_HANDLER_REGISTRY, SCHEDULER } from '../shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ScheduledTaskHandlerRegistry } from '../shared/infrastructure/scheduling/scheduled-task-handler-registry.js';
import type { Scheduler } from '../shared/application/scheduler.js';
import type { Clock } from '../shared/kernel/clock.js';
import { CLOCK } from '../shared/shared.tokens.js';
import type { EscalationRepository } from './domain/escalation.repository.js';
import type { EscalationTicketDigests } from './application/ports/escalation-ticket-digests.js';
import { SyncTicketWithEscalations } from '../ticketing/application/sync-ticket-with-escalations.js';
import { TicketEscalationDigests } from '../ticketing/infrastructure/ticket-escalation-digests.js';
import type { TicketDoc } from '../ticketing/infrastructure/persistence/ticket.schema.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import { TicketingModule } from '../ticketing/ticketing.module.js';
import { TICKET_MODEL, TICKET_RELATION_MODEL } from '../ticketing/ticketing.tokens.js';
import type { TicketRelationDoc } from '../ticketing/infrastructure/persistence/ticket-relation.schema.js';
import { AGENT_ACTORS } from '../identity/identity.tokens.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import { LinkRelatedTickets } from './application/link-related-tickets.js';
import type { RelatedTicketsReader } from './application/ports/related-tickets.reader.js';
import { LinkRelatedTicketsTaskHandler } from './infrastructure/link-related-tickets.task-handler.js';
import { MongoRelatedTicketsReader } from './infrastructure/persistence/mongo-related-tickets.reader.js';
import { EscalateTicket } from './application/escalate-ticket.js';
import { LinkTicketToEscalation } from './application/link-ticket-to-escalation.js';
import { UnlinkTicketFromEscalation } from './application/unlink-ticket-from-escalation.js';
import {
  AddEscalationNote,
  AssignEscalation,
  ProvideEscalationInformation,
  RedirectEscalation,
  ReleaseEscalation,
  RequestEscalationInformation,
  ResolveEscalation,
  ReturnEscalation,
  TakeEscalation,
} from './application/escalation-actions.js';
import type { EscalationDeps } from './application/escalation-deps.js';
import { EscalationPolicy } from './application/escalation.policy.js';
import { CountEscalationQueuesByState, CountMyHelpDeskEscalationsByState, GetEscalation, ListEscalationQueues, ListMyHelpDeskEscalations, ListTeamEscalations, ListTicketEscalations } from './application/escalation-queries.js';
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
const LEVEL_SLA_TERMS = Symbol('LevelSlaTermsDirectory');
const ESCALATION_TICKET_DIGESTS = Symbol('EscalationTicketDigests');
const RELATED_TICKETS_READER = Symbol('RelatedTicketsReader');
const ESCALATION_FIRST_TICKET_READER = Symbol('EscalationFirstTicketReader');
const ESCALATION_NAMES = Symbol('EscalationNames');

/** Registers the consumers of the escalations' events before the dispatcher starts: the personal notices of the team an escalation reaches (SP-17). */
@Injectable()
class EscalationHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(NotifyAgents) private readonly notify: NotifyAgents,
    @Inject(ESCALATION_TEAM_DIRECTORY) private readonly teams: EscalationTeamDirectory,
    @Inject(SCHEDULED_TASK_HANDLER_REGISTRY) private readonly tasks: ScheduledTaskHandlerRegistry,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
    @Inject(RecalculateEscalationLevelSla) private readonly recalculate: RecalculateEscalationLevelSla,
    @Inject(RetargetEscalationLevelSlaForCompany) private readonly retargetForCompany: RetargetEscalationLevelSlaForCompany,
    @Inject(RecomputeLevelSlaDueInstants) private readonly recompute: RecomputeLevelSlaDueInstants,
    @Inject(CheckLevelSlaNotice) private readonly checkNotice: CheckLevelSlaNotice,
    @Inject(ReleaseDeactivatedAgentEscalations) private readonly releaseDeactivated: ReleaseDeactivatedAgentEscalations,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(EVENT_RECORDER) private readonly events: EventRecorder,
    @Inject(DOMAIN_CONTEXT_FACTORY) private readonly contexts: DomainContextFactory,
    @Inject(LinkRelatedTickets) private readonly linkRelated: LinkRelatedTickets,
    @Inject(RefreshEscalationQueueOrder) private readonly refreshOrder: RefreshEscalationQueueOrder,
    @Inject(RepairEscalationQueueOrder) private readonly repairOrder: RepairEscalationQueueOrder,
  ) {}

  onModuleInit(): void {
    this.registry.register(new EscalationNotificationsHandler(this.notify, this.teams));
    // ADR-0059 §2, §3: a priority change of a ticket and a change of a product's calendar reach the level clocks of the escalations (ADR-0058 §6).
    this.registry.register(new LevelSlaPriorityHandler(this.recalculate));
    // ADR-0060 §5: so does a change of the ticket's company (the policy of the new company).
    this.registry.register(new LevelSlaCompanyHandler(this.retargetForCompany));
    this.registry.register(new LevelSlaCalendarHandler(this.scheduler));
    // ADR-0161 §9: the copy of the first ticket (priority rank and subject) that the lists sort by follows the ticket and the escalation's tickets.
    this.registry.register(new EscalationQueueOrderHandler(this.refreshOrder));
    // ADR-0161 §10: and for a day after the upgrade, what a replica of the previous version left without those fields.
    this.tasks.register(new RepairEscalationQueueOrderTaskHandler(this.repairOrder));
    this.tasks.register(new RecomputeLevelSlaDueTaskHandler(this.recompute, this.clock));
    this.tasks.register(new RecomputeLevelSlaDueFollowUpTaskHandler(this.scheduler, this.clock));
    // ADR-0065: what a deactivated agent took goes back to the queue of its team, in the background, per agent, by the system.
    this.registry.register(new AgentDeactivatedWorkScheduler('escalations-deactivated-agent-release', RELEASE_DEACTIVATED_AGENT_TASKS, this.scheduler));
    // ADR-0121 §4: and what an agent took in a product where it was downgraded to VIEWER (the same task, scoped to the product).
    this.registry.register(new AgentDowngradedWorkScheduler('escalations-downgraded-agent-release', RELEASE_DEACTIVATED_AGENT_TASKS, this.scheduler));
    this.tasks.register(new DeactivatedAgentTaskHandler(RELEASE_DEACTIVATED_AGENT_TASKS, this.releaseDeactivated, this.clock));
    this.tasks.register(new DeactivatedAgentFollowUpTaskHandler(RELEASE_DEACTIVATED_AGENT_TASKS, this.scheduler, this.clock));
    // ADR-0058 §5, §6: the at-risk and breach notices of the level clocks, each recorded as a fact once told (ADR-0074 §5).
    this.tasks.register(new LevelSlaNoticeTaskHandler(this.checkNotice, this.notify, this.events, this.contexts));
    // ADR-0076 §2: escalating a ticket links its related tickets, one at a time, as the agent who escalated.
    this.tasks.register(new LinkRelatedTicketsTaskHandler(this.linkRelated));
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
  imports: [MongoModule, EventingModule, SharedModule, SchedulingModule, EscalationStoreModule, TicketStoreModule, TicketingModule, ProductsModule, NotificationsModule, IdentityModule], // IdentityModule: the agent guard
  controllers: [TicketEscalationsController, EscalationsController, MyEscalationsController],
  providers: [
    { provide: ESCALATED_TICKETS, useFactory: (sync: SyncTicketWithEscalations): EscalatedTickets => sync, inject: [SyncTicketWithEscalations] },
    {
      provide: ESCALATION_TICKET_DIGESTS,
      useFactory: (ticketModel: Model<TicketDoc>, tenants: TenantContext): EscalationTicketDigests => new TicketEscalationDigests(new TenantScopedCollection(ticketModel, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    { provide: LEVEL_SLA_TERMS, useFactory: (slas: ProductPolicySlaReader): LevelSlaTermsDirectory => new ProductLevelSlaTermsDirectory(slas), inject: [PRODUCT_POLICY_SLA_READER] },
    {
      provide: EscalationSlaKeeper,
      useFactory: (terms: LevelSlaTermsDirectory, tickets: EscalationTicketDigests, scheduler: Scheduler) =>
        new EscalationSlaKeeper({ terms, tickets, logger: new NestAppLogger(EscalationSlaKeeper.name), notices: new LevelSlaNotices(scheduler) }),
      inject: [LEVEL_SLA_TERMS, ESCALATION_TICKET_DIGESTS, SCHEDULER],
    },
    {
      provide: CheckLevelSlaNotice,
      useFactory: (escalations: EscalationRepository, terms: LevelSlaTermsDirectory, tickets: EscalatedTickets, clock: Clock) => new CheckLevelSlaNotice({ escalations, terms, tickets, clock }),
      inject: [ESCALATION_REPOSITORY, LEVEL_SLA_TERMS, ESCALATED_TICKETS, CLOCK],
    },
    {
      provide: ESCALATION_DEPS,
      useFactory: (
        store: MongoEscalationRepository,
        tickets: EscalatedTickets,
        teams: EscalationTeamDirectory,
        unitOfWork: UnitOfWork,
        contexts: DomainContextFactory,
        ticketDigests: EscalationTicketDigests,
        levelSla: EscalationSlaKeeper,
        terms: LevelSlaTermsDirectory,
        clock: Clock,
        names: EscalationNames,
      ): EscalationDeps => ({ escalations: store, queue: store, tickets, ticketDigests, teams, policy: new EscalationPolicy(), unitOfWork, contexts, levelSla, slaViews: new LevelSlaViews({ terms, clock }), clock, names }),
      inject: [ESCALATION_REPOSITORY, ESCALATED_TICKETS, ESCALATION_TEAM_DIRECTORY, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ESCALATION_TICKET_DIGESTS, EscalationSlaKeeper, LEVEL_SLA_TERMS, CLOCK, ESCALATION_NAMES],
    },
    {
      provide: ESCALATION_NAMES,
      useFactory: (teams: TeamRepository, agents: AgentNamesDirectory): EscalationNames => new DirectoryEscalationNames(teams, agents),
      inject: [TEAM_REPOSITORY, TICKET_LIST_AGENT_NAMES],
    },
    {
      provide: ESCALATION_FIRST_TICKET_READER,
      useFactory: (ticketModel: Model<TicketDoc>, tenants: TenantContext): EscalationFirstTicketReader => new TicketEscalationFirstTicketReader(new TenantScopedCollection(ticketModel, tenants)),
      inject: [TICKET_MODEL, TENANT_CONTEXT],
    },
    {
      provide: RefreshEscalationQueueOrder,
      useFactory: (escalations: MongoEscalationRepository, tickets: EscalationFirstTicketReader) => new RefreshEscalationQueueOrder({ escalations, copies: escalations, tickets }),
      inject: [ESCALATION_REPOSITORY, ESCALATION_FIRST_TICKET_READER],
    },
    {
      provide: RepairEscalationQueueOrder,
      useFactory: (escalations: MongoEscalationRepository, terms: LevelSlaTermsDirectory, refresh: RefreshEscalationQueueOrder, clock: Clock) =>
        new RepairEscalationQueueOrder({ escalations, repairs: escalations, terms, refresh, clock, logger: new NestAppLogger(RepairEscalationQueueOrder.name) }),
      inject: [ESCALATION_REPOSITORY, LEVEL_SLA_TERMS, RefreshEscalationQueueOrder, CLOCK],
    },
    {
      provide: RecalculateEscalationLevelSla,
      useFactory: (escalations: EscalationRepository, keeper: EscalationSlaKeeper, unitOfWork: UnitOfWork, contexts: DomainContextFactory) => new RecalculateEscalationLevelSla({ escalations, keeper, unitOfWork, contexts }),
      inject: [ESCALATION_REPOSITORY, EscalationSlaKeeper, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RetargetEscalationLevelSlaForCompany,
      useFactory: (escalations: EscalationRepository, keeper: EscalationSlaKeeper, unitOfWork: UnitOfWork, contexts: DomainContextFactory) => new RetargetEscalationLevelSlaForCompany({ escalations, keeper, unitOfWork, contexts }),
      inject: [ESCALATION_REPOSITORY, EscalationSlaKeeper, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ReleaseDeactivatedAgentEscalations,
      useFactory: (escalations: EscalationRepository, agents: EscalationAgentAccess, keeper: EscalationSlaKeeper, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new ReleaseDeactivatedAgentEscalations({ escalations, agents, keeper, unitOfWork, contexts, logger: new NestAppLogger(ReleaseDeactivatedAgentEscalations.name) }),
      inject: [ESCALATION_REPOSITORY, AGENT_PRODUCT_ACCESS, EscalationSlaKeeper, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RecomputeLevelSlaDueInstants,
      useFactory: (escalations: EscalationRepository, terms: LevelSlaTermsDirectory, keeper: EscalationSlaKeeper, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new RecomputeLevelSlaDueInstants({ escalations, terms, keeper, unitOfWork, contexts, logger: new NestAppLogger(RecomputeLevelSlaDueInstants.name) }),
      inject: [ESCALATION_REPOSITORY, LEVEL_SLA_TERMS, EscalationSlaKeeper, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: RELATED_TICKETS_READER,
      useFactory: (model: Model<TicketRelationDoc>, tenants: TenantContext): RelatedTicketsReader => new MongoRelatedTicketsReader(new TenantScopedCollection(model, tenants)),
      inject: [TICKET_RELATION_MODEL, TENANT_CONTEXT],
    },
    { provide: EscalateTicket, useFactory: (deps: EscalationDeps, reader: RelatedTicketsReader, scheduler: Scheduler) => new EscalateTicket(deps, { reader, scheduler }), inject: [ESCALATION_DEPS, RELATED_TICKETS_READER, SCHEDULER] },
    {
      provide: LinkRelatedTickets,
      useFactory: (deps: EscalationDeps, related: RelatedTicketsReader, actors: AgentActors, link: LinkTicketToEscalation) =>
        new LinkRelatedTickets({ escalations: deps.escalations, related, actors, link, unitOfWork: deps.unitOfWork }),
      inject: [ESCALATION_DEPS, RELATED_TICKETS_READER, AGENT_ACTORS, LinkTicketToEscalation],
    },
    useCase(TakeEscalation),
    // ADR-0071: assigning reads the agent's role in the product now (the same identity adapter as the release of a deactivated agent).
    { provide: AssignEscalation, useFactory: (deps: EscalationDeps, agents: EscalationAgentAccess) => new AssignEscalation(deps, agents), inject: [ESCALATION_DEPS, AGENT_PRODUCT_ACCESS] },
    useCase(ReleaseEscalation),
    useCase(RequestEscalationInformation),
    useCase(ProvideEscalationInformation),
    useCase(ResolveEscalation),
    useCase(ReturnEscalation),
    useCase(RedirectEscalation),
    useCase(AddEscalationNote),
    useCase(LinkTicketToEscalation),
    useCase(UnlinkTicketFromEscalation),
    useCase(GetEscalation),
    useCase(ListTicketEscalations),
    useCase(ListTeamEscalations),
    useCase(ListEscalationQueues),
    useCase(CountEscalationQueuesByState),
    {
      provide: CountMyHelpDeskEscalationsByState,
      useFactory: (deps: EscalationDeps, tickets: ListTickets) => new CountMyHelpDeskEscalationsByState(deps, new ListTicketsHelpDeskTickets(tickets)),
      inject: [ESCALATION_DEPS, ListTickets],
    },
    {
      provide: ListMyHelpDeskEscalations,
      useFactory: (deps: EscalationDeps, tickets: ListTickets) => new ListMyHelpDeskEscalations(deps, new ListTicketsHelpDeskTickets(tickets)),
      inject: [ESCALATION_DEPS, ListTickets],
    },
    EscalationHandlerRegistration,
  ],
  exports: [EscalateTicket, TakeEscalation, RequestEscalationInformation, ProvideEscalationInformation, ResolveEscalation, ReturnEscalation, RedirectEscalation, AddEscalationNote, LinkTicketToEscalation, UnlinkTicketFromEscalation, GetEscalation, ListTicketEscalations, ListTeamEscalations, ListMyHelpDeskEscalations],
})
export class EscalationsModule {}
