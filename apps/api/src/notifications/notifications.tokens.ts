/** Injection tokens of the notifications context (wiring only; never imported by domain/). */
export const AGENT_NOTIFICATION_MODEL = Symbol('AgentNotificationModel');
/** The store of the notices: `AgentNotificationRepository` and `AgentNotificationReader` in one adapter. */
export const AGENT_NOTIFICATIONS = Symbol('AgentNotifications');
export const NOTIFIED_TICKET_DIRECTORY = Symbol('NotifiedTicketDirectory');
/** `CustomerSubscriptionRepository`: the subscriptions of the agents to contacts and companies (ADR-0140 §1). Exported for the notices of new tickets (ADR-0140 §2). */
export const CUSTOMER_SUBSCRIPTION_MODEL = Symbol('CustomerSubscriptionModel');
export const CUSTOMER_SUBSCRIPTIONS = Symbol('CustomerSubscriptions');
/** What announces every new notice (`notifications.agent-notified`, ADR-0140 §3): the event recorder, the unit of work and the context factory, as one value. */
export const NOTICE_ANNOUNCING = Symbol('NoticeAnnouncing');
