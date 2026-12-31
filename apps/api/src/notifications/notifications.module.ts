import { Inject, Injectable, Module } from '@nestjs/common';
import { notificationsEventSchemas } from '@tasuke/contracts';
import { PersonalDataHoldersModule, personalDataHolderRegistration } from '../privacy/personal-data-holders.module.js';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import { notificationsPersonalDataHolder } from './infrastructure/persistence/notifications-personal-data-holder.js';
import { agentNotificationProductEraser } from './infrastructure/persistence/agent-notification-product-eraser.js';
import type { OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import type { EventSchemaRegistry } from '../shared/infrastructure/persistence/event-schema-registry.js';
import { EVENT_HANDLER_REGISTRY, EVENT_RECORDER, EVENT_SCHEMA_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import type { EventRecorder } from '../shared/application/event-recorder.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS, UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from '../shared/shared.tokens.js';
import type { TicketDoc } from '../ticketing/infrastructure/persistence/ticket.schema.js';
import { TicketNotificationDirectory } from '../ticketing/infrastructure/ticket-notification.directory.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import type { EscalatedTeamsReader } from '../ticketing/application/ports/escalated-teams.reader.js';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { ESCALATION_TICKET_READER } from '../escalations/escalations.tokens.js';
import { TICKET_MODEL } from '../ticketing/ticketing.tokens.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AGENT_ACTORS } from '../identity/identity.tokens.js';
import type { AgentActors } from '../shared/application/agent-actors.js';
import { AgentStoreModule } from '../identity/agent-store.module.js';
import type { EscalationTeamDirectory } from '../escalations/application/ports/escalation-team.directory.js';
import type { AgentProductAccessQuery } from '../products/application/ports/agent-product-access.query.js';
import { ProductsModule } from '../products/products.module.js';
import { AGENT_PRODUCT_ACCESS, ESCALATION_TEAM_DIRECTORY } from '../products/products.tokens.js';
import { EscalationTeamMembers } from './infrastructure/escalation-team-members.js';
import { TeamHelpDeskSupervisors } from './infrastructure/team-help-desk-supervisors.js';
import { NotificationsAutomationAgentNotifier, trialAutomationAgentNotifier } from './infrastructure/automation-agent.notifier.js';
import { AUTOMATION_AGENT_NOTIFIER, AUTOMATION_TRIAL_AGENT_NOTIFIER } from '../automations/automations.tokens.js';
import { BULLETIN_NOTIFIER } from '../bulletins/bulletins.tokens.js';
import { PRIVACY_NOTIFIER } from '../privacy/privacy.tokens.js';
import { NotificationsBulletinNotifier } from './infrastructure/bulletin.notifier.js';
import { NotificationsPrivacyNotifier } from './infrastructure/privacy.notifier.js';
import { CountMyUnreadAccountNotices, ListMyAccountNotices, MarkAccountNoticeRead } from './application/my-account-notices.js';
import { CountMyUnreadNotifications, ListMyNotifications, MarkAllNotificationsRead, MarkNotificationRead } from './application/my-notifications.js';
import { NotificationPolicy } from './application/notification.policy.js';
import { NotifyAgents } from './application/notify-agents.js';
import type { NoticeAnnouncing } from './application/record-notice.js';
import { NotifySubscribers } from './application/notify-subscribers.js';
import { SubscriptionPruningHandler } from './infrastructure/messaging/subscription-pruning.handler.js';
import { PruneGoneSubscriptions } from './application/prune-gone-subscriptions.js';
import { NestAppLogger } from '../shared/infrastructure/nest-app-logger.js';
import { SubscriptionNoticesHandler } from './infrastructure/messaging/subscription-notices.handler.js';
import type { NotifiedTicketDirectory } from './application/ports/notified-ticket.directory.js';
import { MyAccountNoticesController } from './infrastructure/http/my-account-notices.controller.js';
import { MyNotificationsController } from './infrastructure/http/my-notifications.controller.js';
import { AgentNotificationsHandler } from './infrastructure/messaging/agent-notifications.handler.js';
import { AgentRenamedNotificationsHandler } from './infrastructure/messaging/agent-renamed-notifications.handler.js';
import { NotifyRenamedAgent } from './application/notify-renamed-agent.js';
import { AgentAvatarRemovedNotificationsHandler } from './infrastructure/messaging/agent-avatar-removed-notifications.handler.js';
import { NotifyAgentOfAvatarRemoval } from './application/notify-agent-of-avatar-removal.js';
import { AgentNotificationSchema } from './infrastructure/persistence/agent-notification.schema.js';
import type { AgentNotificationDoc } from './infrastructure/persistence/agent-notification.schema.js';
import { MongoAgentNotifications } from './infrastructure/persistence/mongo-agent-notifications.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { SUBSCRIBABLE_CUSTOMERS } from '../contacts/contacts.tokens.js';
import { FollowCustomer } from './application/follow-customer.js';
import { ListMySubscriptions } from './application/list-my-subscriptions.js';
import type { ExistingCustomers, SubscribableCustomers } from './application/ports/subscribable-customers.js';
import { UnfollowCustomer } from './application/unfollow-customer.js';
import type { CustomerSubscriptionRepository } from './domain/customer-subscription.repository.js';
import { MySubscriptionsController } from './infrastructure/http/my-subscriptions.controller.js';
import { CustomerSubscriptionSchema } from './infrastructure/persistence/customer-subscription.schema.js';
import type { CustomerSubscriptionDoc } from './infrastructure/persistence/customer-subscription.schema.js';
import { MongoCustomerSubscriptionRepository } from './infrastructure/persistence/mongo-customer-subscription.repository.js';
import { AGENT_NOTIFICATION_MODEL, AGENT_NOTIFICATIONS, CUSTOMER_SUBSCRIPTION_MODEL, CUSTOMER_SUBSCRIPTIONS, NOTICE_ANNOUNCING, NOTIFIED_TICKET_DIRECTORY } from './notifications.tokens.js';

/** Registers the payload contract of the events of this context before the dispatcher starts (ADR-0021). */
@Injectable()
class NotificationsEventRegistration implements OnModuleInit {
  constructor(@Inject(EVENT_SCHEMA_REGISTRY) private readonly schemas: EventSchemaRegistry) {}

  onModuleInit(): void {
    for (const [type, schema] of Object.entries(notificationsEventSchemas)) this.schemas.register(type, schema);
  }
}

/** Registers the handler that turns ticketing's events into personal notices, before the dispatcher starts (escalations register their own, SP-17). */
@Injectable()
class NotificationHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(NotifyAgents) private readonly notify: NotifyAgents,
    @Inject(NotifyRenamedAgent) private readonly notifyRenamed: NotifyRenamedAgent,
    @Inject(NotifyAgentOfAvatarRemoval) private readonly notifyAvatarRemoved: NotifyAgentOfAvatarRemoval,
    @Inject(NotifySubscribers) private readonly notifySubscribers: NotifySubscribers,
    @Inject(PruneGoneSubscriptions) private readonly pruneSubscriptions: PruneGoneSubscriptions,
  ) {}

  onModuleInit(): void {
    this.registry.register(new AgentNotificationsHandler(this.notify));
    // ADR-0102 §3.6: identity's rename, to the renamed agent alone.
    this.registry.register(new AgentRenamedNotificationsHandler(this.notifyRenamed));
    // ADR-0102 §2.10: an administrator removed another agent's image: to that agent alone, with the reason.
    this.registry.register(new AgentAvatarRemovedNotificationsHandler(this.notifyAvatarRemoved));
    // ADR-0140 §2: a ticket opens, or takes a company: the agents who follow its contact or company.
    this.registry.register(new SubscriptionNoticesHandler(this.notifySubscribers));
    // ADR-0140 §1, ADR-0115 §3: a product was deleted with the contacts only it knew: the subscriptions to a contact or company that is gone.
    this.registry.register(new SubscriptionPruningHandler(this.pruneSubscriptions));
  }
}

/**
 * Notifications context (SP-17): the personal notices of agents in the panel. It reacts to ticketing's events through the dispatcher and asks ticketing about tickets
 * through `NotifiedTicketDirectory`, whose adapter ticketing provides over its own store (`TicketStoreModule` exports the model; the module never reads tickets itself).
 * `GET /v1/me/notifications` and its marks are the panel's bell.
 */
@Module({
  // IdentityModule: the agent guard of the controller. ProductsModule and AgentStoreModule: the supervisors of a help desk (ADR-0058 §5).
  imports: [MongoModule, EventingModule, SharedModule, TicketStoreModule, EscalationStoreModule, IdentityModule, ProductsModule, AgentStoreModule, ProductErasureModule, PersonalDataHoldersModule, ContactsModule],
  controllers: [MyNotificationsController, MyAccountNoticesController, MySubscriptionsController],
  providers: [
    NotificationsEventRegistration,
    // ADR-0140 §1: the contacts and companies agents follow. The repository is exported for the notices of new tickets (§2).
    // ADR-0191 §4: who erases a person from what the agents follow.
    personalDataHolderRegistration('notifications', (tenants: TenantContext, subscriptions: Model<object>) => notificationsPersonalDataHolder(new TenantScopedCollection(subscriptions, tenants)), [TENANT_CONTEXT, CUSTOMER_SUBSCRIPTION_MODEL]),
    { provide: CUSTOMER_SUBSCRIPTION_MODEL, useFactory: (models: TenantModels) => models.model<CustomerSubscriptionDoc>('CustomerSubscription', CustomerSubscriptionSchema), inject: [TENANT_MODELS] },
    {
      provide: CUSTOMER_SUBSCRIPTIONS,
      useFactory: (model: Model<CustomerSubscriptionDoc>, tenants: TenantContext) => new MongoCustomerSubscriptionRepository(new TenantScopedCollection(model, tenants)),
      inject: [CUSTOMER_SUBSCRIPTION_MODEL, TENANT_CONTEXT],
    },
    {
      provide: FollowCustomer,
      useFactory: (subscriptions: CustomerSubscriptionRepository, customers: SubscribableCustomers, events: EventRecorder, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new FollowCustomer({ subscriptions, customers, events, unitOfWork, contexts }),
      inject: [CUSTOMER_SUBSCRIPTIONS, SUBSCRIBABLE_CUSTOMERS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: UnfollowCustomer,
      useFactory: (subscriptions: CustomerSubscriptionRepository, events: EventRecorder, unitOfWork: UnitOfWork, contexts: DomainContextFactory) => new UnfollowCustomer({ subscriptions, events, unitOfWork, contexts }),
      inject: [CUSTOMER_SUBSCRIPTIONS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: PruneGoneSubscriptions,
      useFactory: (subscriptions: CustomerSubscriptionRepository, customers: ExistingCustomers, events: EventRecorder, unitOfWork: UnitOfWork, contexts: DomainContextFactory) =>
        new PruneGoneSubscriptions({ subscriptions, customers, events, unitOfWork, contexts, logger: new NestAppLogger(PruneGoneSubscriptions.name) }),
      inject: [CUSTOMER_SUBSCRIPTIONS, SUBSCRIBABLE_CUSTOMERS, EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: ListMySubscriptions,
      useFactory: (subscriptions: CustomerSubscriptionRepository, customers: SubscribableCustomers) => new ListMySubscriptions({ subscriptions, customers }),
      inject: [CUSTOMER_SUBSCRIPTIONS, SUBSCRIBABLE_CUSTOMERS],
    },
    // ADR-0115 §3: a deleted product takes the notifications about it with it.
    productEraserRegistration('notifications', (tenants: TenantContext, notifications: Model<object>) => agentNotificationProductEraser(new TenantScopedCollection(notifications, tenants)), [TENANT_CONTEXT, AGENT_NOTIFICATION_MODEL]),
    { provide: AGENT_NOTIFICATION_MODEL, useFactory: (models: TenantModels) => models.model<AgentNotificationDoc>('AgentNotification', AgentNotificationSchema), inject: [TENANT_MODELS] },
    {
      provide: AGENT_NOTIFICATIONS,
      useFactory: (model: Model<AgentNotificationDoc>, tenants: TenantContext) => new MongoAgentNotifications(new TenantScopedCollection(model, tenants)),
      inject: [AGENT_NOTIFICATION_MODEL, TENANT_CONTEXT],
    },
    {
      provide: NOTIFIED_TICKET_DIRECTORY,
      // ADR-0055 §6: a ticket escalated to a team of the agent stays visible to them, so the notice of that escalation does not hide itself.
      useFactory: (model: Model<TicketDoc>, tenants: TenantContext, escalations: EscalatedTeamsReader) => new TicketNotificationDirectory(new TenantScopedCollection(model, tenants), escalations),
      inject: [TICKET_MODEL, TENANT_CONTEXT, ESCALATION_TICKET_READER],
    },
    // ADR-0140 §3: every new notice is announced (`notifications.agent-notified`) in the unit of work that stores it; its creators share this one value.
    {
      provide: NOTICE_ANNOUNCING,
      useFactory: (events: EventRecorder, unitOfWork: UnitOfWork, contexts: DomainContextFactory): NoticeAnnouncing => ({ events, unitOfWork, contexts }),
      inject: [EVENT_RECORDER, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY],
    },
    {
      provide: NotifyAgents,
      useFactory: (notifications: MongoAgentNotifications, tickets: NotifiedTicketDirectory, clock: Clock, ids: IdGenerator, teams: EscalationTeamDirectory, access: AgentProductAccessQuery, announcing: NoticeAnnouncing) =>
        new NotifyAgents({ notifications, tickets, policy: new NotificationPolicy(), clock, ids, supervisors: new TeamHelpDeskSupervisors(teams, access), teamMembers: new EscalationTeamMembers(teams), announcing }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, CLOCK, ID_GENERATOR, ESCALATION_TEAM_DIRECTORY, AGENT_PRODUCT_ACCESS, NOTICE_ANNOUNCING],
    },
    {
      provide: NotifyRenamedAgent,
      useFactory: (notifications: MongoAgentNotifications, clock: Clock, ids: IdGenerator, announcing: NoticeAnnouncing) => new NotifyRenamedAgent({ notifications, clock, ids, announcing }),
      inject: [AGENT_NOTIFICATIONS, CLOCK, ID_GENERATOR, NOTICE_ANNOUNCING],
    },
    {
      provide: NotifyAgentOfAvatarRemoval,
      useFactory: (notifications: MongoAgentNotifications, clock: Clock, ids: IdGenerator, announcing: NoticeAnnouncing) => new NotifyAgentOfAvatarRemoval({ notifications, clock, ids, announcing }),
      inject: [AGENT_NOTIFICATIONS, CLOCK, ID_GENERATOR, NOTICE_ANNOUNCING],
    },
    // ADR-0140 §2: the notices of the agents who follow a contact or a company, for the events of new tickets and of a ticket that takes a company.
    {
      provide: NotifySubscribers,
      useFactory: (notifications: MongoAgentNotifications, tickets: NotifiedTicketDirectory, subscriptions: CustomerSubscriptionRepository, agents: AgentActors, clock: Clock, ids: IdGenerator, announcing: NoticeAnnouncing) =>
        new NotifySubscribers({ notifications, tickets, subscriptions, agents, clock, ids, announcing }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, CUSTOMER_SUBSCRIPTIONS, AGENT_ACTORS, CLOCK, ID_GENERATOR, NOTICE_ANNOUNCING],
    },
    // ADR-0085 §3: the notice of a rule to agents, for the automations engine.
    {
      provide: AUTOMATION_AGENT_NOTIFIER,
      useFactory: (notify: NotifyAgents, teams: EscalationTeamDirectory, access: AgentProductAccessQuery) => new NotificationsAutomationAgentNotifier(notify, teams, access),
      inject: [NotifyAgents, ESCALATION_TEAM_DIRECTORY, AGENT_PRODUCT_ACCESS],
    },
    // ADR-0148 §5: the same for the trial of a rule, which tells nobody.
    {
      provide: AUTOMATION_TRIAL_AGENT_NOTIFIER,
      useFactory: (tickets: NotifiedTicketDirectory, clock: Clock, ids: IdGenerator, teams: EscalationTeamDirectory, access: AgentProductAccessQuery) =>
        trialAutomationAgentNotifier({ tickets, policy: new NotificationPolicy(), clock, ids }, teams, access),
      inject: [NOTIFIED_TICKET_DIRECTORY, CLOCK, ID_GENERATOR, ESCALATION_TEAM_DIRECTORY, AGENT_PRODUCT_ACCESS],
    },
    // ADR-0173 §2, §6: the hour of a maintenance and the draft of an alert, for the bulletins context.
    {
      provide: BULLETIN_NOTIFIER,
      useFactory: (notifications: MongoAgentNotifications, clock: Clock, ids: IdGenerator, announcing: NoticeAnnouncing) => new NotificationsBulletinNotifier({ notifications, clock, ids, announcing }),
      inject: [AGENT_NOTIFICATIONS, CLOCK, ID_GENERATOR, NOTICE_ANNOUNCING],
    },
    // ADR-0191 §1: a request about personal data that is about to be due, for the privacy context.
    {
      provide: PRIVACY_NOTIFIER,
      useFactory: (notifications: MongoAgentNotifications, clock: Clock, ids: IdGenerator, announcing: NoticeAnnouncing) => new NotificationsPrivacyNotifier({ notifications, clock, ids, announcing }),
      inject: [AGENT_NOTIFICATIONS, CLOCK, ID_GENERATOR, NOTICE_ANNOUNCING],
    },
    {
      provide: ListMyNotifications,
      useFactory: (notifications: MongoAgentNotifications, tickets: NotifiedTicketDirectory, customers: SubscribableCustomers) => new ListMyNotifications({ notifications, tickets, customers }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, SUBSCRIBABLE_CUSTOMERS],
    },
    {
      provide: CountMyUnreadNotifications,
      useFactory: (notifications: MongoAgentNotifications, tickets: NotifiedTicketDirectory) => new CountMyUnreadNotifications({ notifications, tickets }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY],
    },
    {
      provide: MarkNotificationRead,
      useFactory: (notices: MongoAgentNotifications, tickets: NotifiedTicketDirectory, clock: Clock) => new MarkNotificationRead({ notices, tickets, clock }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, CLOCK],
    },
    {
      provide: MarkAllNotificationsRead,
      useFactory: (notices: MongoAgentNotifications, clock: Clock) => new MarkAllNotificationsRead({ notices, clock }),
      inject: [AGENT_NOTIFICATIONS, CLOCK],
    },
    // ADR-0102 §3.6: the notices about the agent themself (no ticket), apart from the bell's ticket list.
    {
      provide: ListMyAccountNotices,
      useFactory: (notifications: MongoAgentNotifications) => new ListMyAccountNotices({ notifications }),
      inject: [AGENT_NOTIFICATIONS],
    },
    {
      provide: CountMyUnreadAccountNotices,
      useFactory: (notifications: MongoAgentNotifications) => new CountMyUnreadAccountNotices({ notifications }),
      inject: [AGENT_NOTIFICATIONS],
    },
    {
      provide: MarkAccountNoticeRead,
      useFactory: (notices: MongoAgentNotifications, clock: Clock) => new MarkAccountNoticeRead({ notices, clock }),
      inject: [AGENT_NOTIFICATIONS, CLOCK],
    },
    NotificationHandlerRegistration,
  ],
  exports: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, NotifyAgents, AUTOMATION_AGENT_NOTIFIER, AUTOMATION_TRIAL_AGENT_NOTIFIER, BULLETIN_NOTIFIER, PRIVACY_NOTIFIER, CUSTOMER_SUBSCRIPTIONS],
})
export class NotificationsModule {}
