import { Inject, Injectable, Module } from '@nestjs/common';
import { ProductErasureModule, productEraserRegistration } from '../products/product-erasure.module.js';
import { agentNotificationProductEraser } from './infrastructure/persistence/agent-notification-product-eraser.js';
import type { OnModuleInit } from '@nestjs/common';
import type { Model } from 'mongoose';
import { EventingModule } from '../shared/infrastructure/eventing.module.js';
import type { EventHandlerRegistry } from '../shared/infrastructure/messaging/event-handler-registry.js';
import { EVENT_HANDLER_REGISTRY } from '../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { TENANT_MODELS } from '../shared/infrastructure/persistence/persistence.tokens.js';
import type { TenantModels } from '../shared/infrastructure/persistence/tenant-models.js';
import { TenantScopedCollection } from '../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { TENANT_CONTEXT } from '../shared/infrastructure/tenancy/tenancy.tokens.js';
import type { TenantContext } from '../shared/infrastructure/tenancy/tenant-context.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { IdGenerator } from '../shared/kernel/id-generator.js';
import { SharedModule } from '../shared/shared.module.js';
import { CLOCK, ID_GENERATOR } from '../shared/shared.tokens.js';
import type { TicketDoc } from '../ticketing/infrastructure/persistence/ticket.schema.js';
import { TicketNotificationDirectory } from '../ticketing/infrastructure/ticket-notification.directory.js';
import { TicketStoreModule } from '../ticketing/ticket-store.module.js';
import type { EscalatedTeamsReader } from '../ticketing/application/ports/escalated-teams.reader.js';
import { EscalationStoreModule } from '../escalations/escalation-store.module.js';
import { ESCALATION_TICKET_READER } from '../escalations/escalations.tokens.js';
import { TICKET_MODEL } from '../ticketing/ticketing.tokens.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AgentStoreModule } from '../identity/agent-store.module.js';
import type { EscalationTeamDirectory } from '../escalations/application/ports/escalation-team.directory.js';
import type { AgentProductAccessQuery } from '../products/application/ports/agent-product-access.query.js';
import { ProductsModule } from '../products/products.module.js';
import { AGENT_PRODUCT_ACCESS, ESCALATION_TEAM_DIRECTORY } from '../products/products.tokens.js';
import { TeamHelpDeskSupervisors } from './infrastructure/team-help-desk-supervisors.js';
import { NotificationsAutomationAgentNotifier } from './infrastructure/automation-agent.notifier.js';
import { AUTOMATION_AGENT_NOTIFIER } from '../automations/automations.tokens.js';
import { CountMyUnreadAccountNotices, ListMyAccountNotices, MarkAccountNoticeRead } from './application/my-account-notices.js';
import { CountMyUnreadNotifications, ListMyNotifications, MarkAllNotificationsRead, MarkNotificationRead } from './application/my-notifications.js';
import { NotificationPolicy } from './application/notification.policy.js';
import { NotifyAgents } from './application/notify-agents.js';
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
import { AGENT_NOTIFICATION_MODEL, AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY } from './notifications.tokens.js';

/** Registers the handler that turns ticketing's events into personal notices, before the dispatcher starts (escalations register their own, SP-17). */
@Injectable()
class NotificationHandlerRegistration implements OnModuleInit {
  constructor(
    @Inject(EVENT_HANDLER_REGISTRY) private readonly registry: EventHandlerRegistry,
    @Inject(NotifyAgents) private readonly notify: NotifyAgents,
    @Inject(NotifyRenamedAgent) private readonly notifyRenamed: NotifyRenamedAgent,
    @Inject(NotifyAgentOfAvatarRemoval) private readonly notifyAvatarRemoved: NotifyAgentOfAvatarRemoval,
  ) {}

  onModuleInit(): void {
    this.registry.register(new AgentNotificationsHandler(this.notify));
    // ADR-0102 §3.6: identity's rename, to the renamed agent alone.
    this.registry.register(new AgentRenamedNotificationsHandler(this.notifyRenamed));
    // ADR-0102 §2.10: an administrator removed another agent's image: to that agent alone, with the reason.
    this.registry.register(new AgentAvatarRemovedNotificationsHandler(this.notifyAvatarRemoved));
  }
}

/**
 * Notifications context (SP-17): the personal notices of agents in the panel. It reacts to ticketing's events through the dispatcher and asks ticketing about tickets
 * through `NotifiedTicketDirectory`, whose adapter ticketing provides over its own store (`TicketStoreModule` exports the model; the module never reads tickets itself).
 * `GET /v1/me/notifications` and its marks are the panel's bell.
 */
@Module({
  // IdentityModule: the agent guard of the controller. ProductsModule and AgentStoreModule: the supervisors of a help desk (ADR-0058 §5).
  imports: [MongoModule, EventingModule, SharedModule, TicketStoreModule, EscalationStoreModule, IdentityModule, ProductsModule, AgentStoreModule, ProductErasureModule],
  controllers: [MyNotificationsController, MyAccountNoticesController],
  providers: [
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
    {
      provide: NotifyAgents,
      useFactory: (notifications: MongoAgentNotifications, tickets: NotifiedTicketDirectory, clock: Clock, ids: IdGenerator, teams: EscalationTeamDirectory, access: AgentProductAccessQuery) =>
        new NotifyAgents({ notifications, tickets, policy: new NotificationPolicy(), clock, ids, supervisors: new TeamHelpDeskSupervisors(teams, access) }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, CLOCK, ID_GENERATOR, ESCALATION_TEAM_DIRECTORY, AGENT_PRODUCT_ACCESS],
    },
    {
      provide: NotifyRenamedAgent,
      useFactory: (notifications: MongoAgentNotifications, clock: Clock, ids: IdGenerator) => new NotifyRenamedAgent({ notifications, clock, ids }),
      inject: [AGENT_NOTIFICATIONS, CLOCK, ID_GENERATOR],
    },
    {
      provide: NotifyAgentOfAvatarRemoval,
      useFactory: (notifications: MongoAgentNotifications, clock: Clock, ids: IdGenerator) => new NotifyAgentOfAvatarRemoval({ notifications, clock, ids }),
      inject: [AGENT_NOTIFICATIONS, CLOCK, ID_GENERATOR],
    },
    // ADR-0085 §3: the notice of a rule to agents, for the automations engine.
    {
      provide: AUTOMATION_AGENT_NOTIFIER,
      useFactory: (notify: NotifyAgents, teams: EscalationTeamDirectory, access: AgentProductAccessQuery) => new NotificationsAutomationAgentNotifier(notify, teams, access),
      inject: [NotifyAgents, ESCALATION_TEAM_DIRECTORY, AGENT_PRODUCT_ACCESS],
    },
    {
      provide: ListMyNotifications,
      useFactory: (notifications: MongoAgentNotifications, tickets: NotifiedTicketDirectory) => new ListMyNotifications({ notifications, tickets }),
      inject: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY],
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
  exports: [AGENT_NOTIFICATIONS, NOTIFIED_TICKET_DIRECTORY, NotifyAgents, AUTOMATION_AGENT_NOTIFIER],
})
export class NotificationsModule {}
