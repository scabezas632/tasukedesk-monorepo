import { z } from 'zod';
import { notificationKindSchema } from './notifications.js';
import { subscriptionTargetSchema } from './subscriptions.js';

/** ADR-0140 §6: the type of the event of a new subscription. */
export const NOTIFICATIONS_SUBSCRIPTION_ADDED = 'notifications.subscription-added';
/** ADR-0140 §6: the type of the event of a removed subscription. */
export const NOTIFICATIONS_SUBSCRIPTION_REMOVED = 'notifications.subscription-removed';

/** ADR-0140 §3: the type of the event of every personal notice stored, the one the Slack direct message of the notice follows. */
export const NOTIFICATIONS_AGENT_NOTIFIED = 'notifications.agent-notified';

/** Ids only, never a name or an e-mail address (ADR-0140 §6, golden rule 7). */
const subscriptionPayload = z.strictObject({ agentId: z.uuid(), target: subscriptionTargetSchema, targetId: z.uuid() });

/** Payload contract of the notifications context's events (outbox, ADR-0021). The agent who follows rides on the payload and on the envelope's actor. */
export const notificationsEventSchemas = {
  [NOTIFICATIONS_SUBSCRIPTION_ADDED]: subscriptionPayload,
  [NOTIFICATIONS_SUBSCRIPTION_REMOVED]: subscriptionPayload,
  /** A personal notice was stored for an agent: its id, who it is for and its kind. Nothing of its ticket, text or facts (golden rules 2 and 7). */
  [NOTIFICATIONS_AGENT_NOTIFIED]: z.strictObject({ noticeId: z.uuid(), recipientId: z.uuid(), kind: notificationKindSchema }),
} as const;

export type NotificationsEventType = keyof typeof notificationsEventSchemas;
