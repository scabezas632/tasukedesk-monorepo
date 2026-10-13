/** Injection tokens of the notifications context (wiring only; never imported by domain/). */
export const AGENT_NOTIFICATION_MODEL = Symbol('AgentNotificationModel');
/** The store of the notices: `AgentNotificationRepository` and `AgentNotificationReader` in one adapter. */
export const AGENT_NOTIFICATIONS = Symbol('AgentNotifications');
export const NOTIFIED_TICKET_DIRECTORY = Symbol('NotifiedTicketDirectory');
