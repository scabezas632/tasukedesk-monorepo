import { fewNamesSchema } from './few-names.js';
import { avatarRemovalReasonSchema } from './identity.js';
import { satisfactionScaleSchema } from './satisfaction-survey-settings.js';
import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';
import { subscriptionTargetSchema } from './subscriptions.js';
import { bounceCodeSchema, originTicketEndStateSchema } from './ticketing-events.js';

const id = z.uuid();
const instant = z.iso.datetime();

/**
 * What an agent is told about (SP-17): a ticket assigned to them by somebody else, a public customer message on a ticket they have, or an escalation opened to one of
 * their teams (declared now; produced once the escalations context exists, Phase 3). Clients must tolerate kinds they do not know (ADR-0016: `/v1` only grows) and
 * word each kind themselves: a notice carries no text. `SLA_AT_RISK` and `SLA_BREACHED` (ADR-0058 §5): a customer clock of the ticket entered its last quarter or
 * reached its target, told to the assignee or, when nobody has the ticket, to its help desk's supervisors. `ESCALATION_SLA_AT_RISK` and `ESCALATION_SLA_BREACHED`
 * (ADR-0058 §6): the same for a level target of an escalation of the ticket, told to who took it or, while nobody did, to its team's supervisors. `REPLY_BOUNCED`
 * (ADR-0061 §7): a reply that was sent bounced, told to its author and the assignee or, when nobody has the ticket, to its help desk's supervisors.
 * `ESCALATION_ASSIGNED` and `ESCALATION_UNASSIGNED` (ADR-0071 §5): an escalation was assigned to the agent, or taken from them, by somebody else.
 * `ESCALATION_RELEASED` (ADR-0071 §9): a person released an escalation of the agent's team, which waits for somebody to take it.
 * `AUTOMATION_NOTICE` (ADR-0085 §3): a rule of the product told the agent about the ticket; the one kind that carries a text, its admin's (`automation`).
 * `INTERNAL_REQUEST_RESOLVED` and `INTERNAL_REQUEST_REPLIED` (ADR-0110 §3, §5): an internal request of the ticket was resolved, or its product replied; told to the
 * assignee of the ticket or, when nobody has it, to who opened the request. Both point at the ORIGIN ticket, the one the recipient reads.
 * `INTERNAL_REQUEST_ORIGIN_ENDED` (ADR-0154 §2): the origin ticket of an internal request ended (the first time only); told to the assignee of the DEPENDENT ticket or, when
 * nobody has it, to its owner team's active members, never to who ended the origin. It points at the dependent ticket, the one the recipient reads, and carries
 * `originEnded`: the origin's number and product and the state it ended in; never its subject or its messages (golden rule 7).
 * `AGENT_RENAMED` (ADR-0102 §3.6): the agent's display name changed. `AGENT_AVATAR_REMOVED` (ADR-0102 §2.10): an administrator removed the agent's image. Neither
 * has a ticket, so they are never in this list (its ticket fields are required): they are account notices, listed by `GET /v1/me/account-notices`.
 * `MAINTENANCE_DUE` (ADR-0173 §2): a maintenance told to the customers had to begin, or to end, and somebody has to say so; told to who published it. It has no ticket
 * either: an account notice too.
 * `INCIDENT_DRAFTED` (ADR-0173 §6): an alert of the monitoring left a draft, and somebody has to decide whether the customers are told; told to everybody who publishes.
 * An account notice too. It says what fails as the customers call it, never the services the alert named.
 * `PERSONAL_DATA_REQUEST_DUE` (ADR-0191 §1): a request about personal data is about to be due, or due that day; told to everybody responsible for privacy. An account notice
 * too, which never says who asked.
 * `PERSONAL_DATA_ERASURE` (ADR-0191 §4): the erasure of one of those requests did not start, stopped or finished; told to the same people. An account notice too.
 * `CUSTOMER_FIELDS_CHANGED` (ADR-0118 §10): the customer edited the custom fields of a ticket the agent has; the notice never carries the values.
 * `SUBSCRIPTION_TICKET` (ADR-0140 §2): a ticket of a contact or company the agent follows was opened, or linked to the company (`subscription`).
 */
export const notificationKindSchema = z
  .enum(['TICKET_ASSIGNED', 'CUSTOMER_MESSAGE', 'ESCALATION_OPENED', 'ESCALATION_INFORMATION_REQUESTED', 'ESCALATION_RESOLVED', 'ESCALATION_RETURNED', 'ESCALATION_ASSIGNED', 'ESCALATION_UNASSIGNED', 'ESCALATION_RELEASED', 'SLA_AT_RISK', 'SLA_BREACHED', 'ESCALATION_SLA_AT_RISK', 'ESCALATION_SLA_BREACHED', 'REPLY_BOUNCED', 'AUTOMATION_NOTICE', 'SATISFACTION_LOW_RATING', 'INTERNAL_REQUEST_RESOLVED', 'INTERNAL_REQUEST_REPLIED', 'INTERNAL_REQUEST_ORIGIN_ENDED', 'AGENT_RENAMED', 'AGENT_AVATAR_REMOVED', 'CUSTOMER_FIELDS_CHANGED', 'SUBSCRIPTION_TICKET', 'MAINTENANCE_DUE', 'INCIDENT_DRAFTED', 'PERSONAL_DATA_REQUEST_DUE', 'PERSONAL_DATA_ERASURE'])
  .meta({ id: 'NotificationKind' });

/** The clock an SLA notice is about: a customer clock (ADR-0058 §5: the first response or the resolution) or a level clock (§6: the time to take or to resolve). */
/** Why a reply bounced (ADR-0061 §6): a closed set, never the address or the text of the report. */
export const notificationBounceCodeSchema = bounceCodeSchema.meta({ id: 'NotificationBounceCode' });

export const notificationSlaClockSchema = z.enum(['FIRST_RESPONSE', 'RESOLUTION', 'TAKE', 'RESOLVE']).meta({ id: 'NotificationSlaClock' });

/** ADR-0140 §2: why a subscriber of a contact or company was told about a ticket: it was opened, or it was linked to the company. */
export const subscriptionNoticeReasonSchema = z.enum(['OPENED', 'LINKED']).meta({ id: 'SubscriptionNoticeReason' });

export const subscriptionNoticeSchema = z
  .object({ target: subscriptionTargetSchema, targetId: id, reason: subscriptionNoticeReasonSchema, name: z.string().nullable() })
  .meta({ id: 'SubscriptionNotice' });

/**
 * One personal notice of the agent who asks. Minimal on purpose (golden rule 7): the ticket by id and number, its product and the kind; never a message, a customer's
 * name or address. A response schema is an allowlist: nothing else leaves.
 */
export const agentNotificationSchema = z
  .object({
    id,
    kind: notificationKindSchema,
    ticketId: id,
    ticketNumber: z.string().min(1),
    productId: id,
    /** Which customer clock an SLA notice is about; `null` (or absent) for every other kind. */
    slaClock: notificationSlaClockSchema.nullable().optional(),
    /** Why the reply of a `REPLY_BOUNCED` notice bounced; `null` (or absent) for every other kind. */
    bounceCode: notificationBounceCodeSchema.nullable().optional(),
    /**
     * The rule of an `AUTOMATION_NOTICE` (ADR-0085 §3, §5): its id, its name and the text its admin wrote for the agents, as they were when it ran. Configuration
     * of the product, never a customer's or an agent's words. `null` (or absent) for every other kind.
     */
    automation: z.object({ ruleId: id, ruleName: z.string(), text: z.string() }).nullable().optional(),
    /** ADR-0086 §7: the rating value of a `SATISFACTION_LOW_RATING` notice; `null` (or absent) for every other kind. */
    satisfactionRating: z.number().int().nullable().optional(),
    /** ADR-0086 §5: the scale of that rating, so a client says a thumbs-down as «bad», not «0»; absent for every other kind and on older notices. */
    satisfactionScale: satisfactionScaleSchema.nullable().optional(),
    /**
     * ADR-0140 §2: what a `SUBSCRIPTION_TICKET` notice follows: the contact or company (`target`, `targetId`), why it was told (`reason`: a new ticket, or a ticket linked
     * to the company) and its CURRENT `name` for the reader, `null` when they can no longer read it. `null` (or absent) for every other kind.
     */
    subscription: subscriptionNoticeSchema.nullable().optional(),
    /**
     * ADR-0154 §2: the origin ticket of an `INTERNAL_REQUEST_ORIGIN_ENDED` notice: its number and product, and the state it ended in (`SOLVED`, `CLOSED` or `DISCARDED`).
     * Never its subject or its messages. Absent for every other kind.
     */
    originEnded: z.object({ ticketNumber: z.string().min(1), productId: id, state: originTicketEndStateSchema }).optional(),
    createdAt: instant,
    /** `null` while unread. */
    readAt: instant.nullable(),
  })
  .meta({ id: 'AgentNotification' });
export type AgentNotification = z.infer<typeof agentNotificationSchema>;

/** A page of `GET /v1/me/notifications`, newest first, and every unread notice the agent may see (not only this page's). */
export const agentNotificationListSchema = z
  .object({ items: z.array(agentNotificationSchema), nextCursor: z.string().nullable(), unreadCount: z.number().int().min(0) })
  .meta({ id: 'AgentNotificationList' });
export type AgentNotificationList = z.infer<typeof agentNotificationListSchema>;

/**
 * Where the API stops counting unread notices, ticket and account ones alike (its `MAX_UNREAD_COUNTED` and `MAX_UNREAD_ACCOUNT_NOTICES`, which a test of the API
 * holds equal to the wording below): the bell shows "99+" past 99, so a poll costs the same however many stay unread.
 */
const UNREAD_COUNT_CAP = 100;
const CAPPED_UNREAD_COUNT = `capped at ${UNREAD_COUNT_CAP}: the bell shows ${UNREAD_COUNT_CAP - 1}+ past ${UNREAD_COUNT_CAP - 1}`;

/** `GET /v1/me/notifications/unread-count`: what the bell polls. */
export const unreadNotificationCountSchema = z
  .object({ unreadCount: z.number().int().min(0).meta({ description: `The unread notices, ${CAPPED_UNREAD_COUNT}` }) })
  .meta({ id: 'UnreadNotificationCount' });
export type UnreadNotificationCount = z.infer<typeof unreadNotificationCountSchema>;

/** The page of `GET /v1/me/notifications`. STRICT: a parameter nobody declared is refused. */
export const listMyNotificationsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListMyNotificationsQuery = z.infer<typeof listMyNotificationsQuerySchema>;

/**
 * ADR-0102 §3.6: a notice of the agent that has no ticket, as `GET /v1/me/account-notices` lists it. Clients must tolerate kinds they do not know, and word each kind
 * themselves: `AGENT_RENAMED` with the agent's current name and `rename.provider` (the slug of the provider the name came from, `null` when an administrator renamed the
 * agent); `AGENT_AVATAR_REMOVED` (§2.10) with `avatarRemoval.reason`, why an administrator removed the agent's image; `MAINTENANCE_DUE` (ADR-0173 §2) with `maintenance`; `INCIDENT_DRAFTED`
 * (§6) with `incident`; `PERSONAL_DATA_REQUEST_DUE` (ADR-0191 §1) with `personalDataRequest`; `PERSONAL_DATA_ERASURE` (§4) with
 * `personalDataErasure`.
 * Never the name or the image itself, nor who renamed or removed (golden rule 7: the audit has it).
 */
export const accountNoticeSchema = z
  .object({
    id,
    kind: notificationKindSchema,
    /** Where the new name of an `AGENT_RENAMED` notice came from; `null` (or absent) for every other kind. */
    rename: z.object({ provider: z.string().nullable() }).nullable().optional(),
    /** Why an administrator removed the agent's image, for an `AGENT_AVATAR_REMOVED` notice; `null` (or absent) for every other kind. */
    avatarRemoval: z.object({ reason: avatarRemovalReasonSchema }).nullable().optional(),
    /** Of a `MAINTENANCE_DUE` notice: its bulletin, the title the customers read, and whether it had to begin or to end. Absent for every other kind. */
    maintenance: z.object({ bulletinId: id, title: z.string(), moment: z.enum(['START', 'END']) }).optional(),
    /**
     * Of an `INCIDENT_DRAFTED` notice: the draft, what fails as the customers call it (no component while nobody said what the services of the alert affect), the groups of
     * those components, and since when. Absent for every other kind.
     */
    incident: z.object({ bulletinId: id, components: fewNamesSchema, groups: fewNamesSchema, since: instant }).optional(),
    /** Of a `PERSONAL_DATA_REQUEST_DUE` notice: the request, its number (`PRI-12`) and the last day to answer it. Never who asked. Absent for every other kind. */
    personalDataRequest: z.object({ requestId: id, number: z.string(), dueOn: z.iso.date() }).optional(),
    /**
     * Of a `PERSONAL_DATA_ERASURE` notice: the request, its number, and how its erasure is. `BLOCKED`: it did not start, because a ticket was opened again. `STOPPED`: it needs
     * somebody. `FINISHED`: the person has to be told. Absent for every other kind.
     */
    personalDataErasure: z.object({ requestId: id, number: z.string(), outcome: z.enum(['BLOCKED', 'STOPPED', 'FINISHED']) }).optional(),
    createdAt: instant,
    /** `null` while unread. */
    readAt: instant.nullable(),
  })
  .meta({ id: 'AccountNotice' });
export type AccountNotice = z.infer<typeof accountNoticeSchema>;

/** A page of `GET /v1/me/account-notices`, newest first, and the unread account notices of the agent (not only this page's), counted up to {@link UNREAD_COUNT_CAP}. */
export const accountNoticeListSchema = z
  .object({
    items: z.array(accountNoticeSchema),
    nextCursor: z.string().nullable(),
    unreadCount: z.number().int().min(0).meta({ description: `The agent's unread account notices, not only this page's, ${CAPPED_UNREAD_COUNT}` }),
  })
  .meta({ id: 'AccountNoticeList' });
export type AccountNoticeList = z.infer<typeof accountNoticeListSchema>;
