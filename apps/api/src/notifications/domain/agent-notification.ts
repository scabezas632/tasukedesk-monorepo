import type { SatisfactionScale } from '../../shared/kernel/satisfaction-scale.js';
/**
 * What an agent is told about (SP-17). The panel's bell words each kind itself (i18n): the notice carries no text. The escalations context feeds the escalation
 * kinds: `ESCALATION_OPENED` to the team it reaches, three steps to the agent the ticket is assigned to (ADR-0056 §2), the two level SLA notices
 * (ADR-0058 §6) to who took the escalation or the supervisors of its team, and its assignments and releases by a person (ADR-0071 §5, §9).
 */
export const NotificationKind = {
  TICKET_ASSIGNED: 'TICKET_ASSIGNED',
  CUSTOMER_MESSAGE: 'CUSTOMER_MESSAGE',
  ESCALATION_OPENED: 'ESCALATION_OPENED',
  ESCALATION_INFORMATION_REQUESTED: 'ESCALATION_INFORMATION_REQUESTED',
  ESCALATION_RESOLVED: 'ESCALATION_RESOLVED',
  ESCALATION_RETURNED: 'ESCALATION_RETURNED',
  /** ADR-0071 §5: an escalation was assigned to the agent by somebody else. */
  ESCALATION_ASSIGNED: 'ESCALATION_ASSIGNED',
  /** ADR-0071 §5: somebody else reassigned an escalation the agent held («Ya no tienes esta derivación»). */
  ESCALATION_UNASSIGNED: 'ESCALATION_UNASSIGNED',
  /** ADR-0071 §9: a person released an escalation of the agent's team: it waits for somebody to take it. */
  ESCALATION_RELEASED: 'ESCALATION_RELEASED',
  /** ADR-0058 §5: a customer clock of the ticket entered its last quarter, or reached its target. `slaClock` says which. */
  SLA_AT_RISK: 'SLA_AT_RISK',
  SLA_BREACHED: 'SLA_BREACHED',
  /** ADR-0058 §6: a level target of an escalation of the ticket entered its last quarter, or reached its target. `slaClock` says which (`TAKE`, `RESOLVE`). */
  ESCALATION_SLA_AT_RISK: 'ESCALATION_SLA_AT_RISK',
  ESCALATION_SLA_BREACHED: 'ESCALATION_SLA_BREACHED',
  /** ADR-0061 §7: a reply that was sent bounced. `bounceCode` says why. */
  REPLY_BOUNCED: 'REPLY_BOUNCED',
  /** ADR-0085 §3: a rule of the product told the agent about the ticket. `automation` says which rule and what its admin wrote. */
  AUTOMATION_NOTICE: 'AUTOMATION_NOTICE',
  /** ADR-0086 §7: a low satisfaction rating on a ticket the agent was assigned to when the survey was sent. */
  SATISFACTION_LOW_RATING: 'SATISFACTION_LOW_RATING',
  /** ADR-0110 §3: a dependent ticket of the ticket (an internal request to another product) was resolved. The notice points at the origin ticket. */
  INTERNAL_REQUEST_RESOLVED: 'INTERNAL_REQUEST_RESOLVED',
  /**
   * ADR-0154 §2: the origin ticket of an internal request ended, the first time. The notice points at the DEPENDENT ticket (the one the recipient reads) and
   * `originEnded` says which origin ticket and how it ended; never its subject or its messages.
   */
  INTERNAL_REQUEST_ORIGIN_ENDED: 'INTERNAL_REQUEST_ORIGIN_ENDED',
  /** ADR-0110 §5: the product of an internal request of the ticket replied, delivered in the panel. The notice points at the origin ticket, never the text. */
  INTERNAL_REQUEST_REPLIED: 'INTERNAL_REQUEST_REPLIED',
  /**
   * ADR-0102 §3.6: the agent's display name changed (a sign-in through a trusted provider, or an admin). About the agent, not a ticket: it has no ticket, and it
   * reaches only the renamed agent, outside the rules of the organization. `rename` says where the name came from; the bell words the CURRENT name itself.
   */
  AGENT_RENAMED: 'AGENT_RENAMED',
  /**
   * ADR-0102 §2.10: an administrator removed the agent's image. About the agent, not a ticket, like `AGENT_RENAMED`: it reaches only that agent, outside the rules
   * of the organization. `avatarRemoval` says why; never who removed it, nor the image.
   */
  AGENT_AVATAR_REMOVED: 'AGENT_AVATAR_REMOVED',
  /** ADR-0118 §10: the customer edited the custom fields of the ticket the agent is assigned to. Never the values (golden rule 7). */
  CUSTOMER_FIELDS_CHANGED: 'CUSTOMER_FIELDS_CHANGED',
  /** ADR-0140 §2: a ticket of a contact or company the agent follows was opened, or linked to the company. `subscription` says which and why. */
  SUBSCRIPTION_TICKET: 'SUBSCRIPTION_TICKET',
  /** ADR-0173 §2: a maintenance had to begin, or to end, and nobody said so yet. It has no ticket. `maintenance` says which and what it waits for. */
  MAINTENANCE_DUE: 'MAINTENANCE_DUE',
  /** ADR-0173 §6: an alert of the monitoring left a draft, and somebody has to decide whether the customers are told. It has no ticket. `incident` says which. */
  INCIDENT_DRAFTED: 'INCIDENT_DRAFTED',
  /** ADR-0191 §1: a request about personal data is about to be due. It has no ticket. `personalDataRequest` says which and when. */
  PERSONAL_DATA_REQUEST_DUE: 'PERSONAL_DATA_REQUEST_DUE',
  /** ADR-0191 §4: an erasure did not start, stopped or finished, and somebody has to go on. It has no ticket. `personalDataErasure` says which. */
  PERSONAL_DATA_ERASURE: 'PERSONAL_DATA_ERASURE',
} as const;
export type NotificationKind = (typeof NotificationKind)[keyof typeof NotificationKind];

/** The clock an SLA notice is about, a closed set as the bell words it: a customer clock (ADR-0058 §1) or a level clock of an escalation (§6). */
export const NotificationSlaClock = {
  FIRST_RESPONSE: 'FIRST_RESPONSE',
  RESOLUTION: 'RESOLUTION',
  TAKE: 'TAKE',
  RESOLVE: 'RESOLVE',
} as const;
export const NOTIFICATION_SLA_CLOCKS: readonly NotificationSlaClock[] = Object.freeze(Object.values(NotificationSlaClock));
export type NotificationSlaClock = (typeof NotificationSlaClock)[keyof typeof NotificationSlaClock];

/** Why the reply of a `REPLY_BOUNCED` notice bounced (ADR-0061 §6): a closed set, never the address or the text of the report (golden rule 7). */
export const NotificationBounceCode = {
  UNKNOWN_RECIPIENT: 'UNKNOWN_RECIPIENT',
  MAILBOX_FULL: 'MAILBOX_FULL',
  MAILBOX_UNAVAILABLE: 'MAILBOX_UNAVAILABLE',
  REJECTED: 'REJECTED',
  OTHER: 'OTHER',
} as const;
export const NOTIFICATION_BOUNCE_CODES: readonly NotificationBounceCode[] = Object.freeze(Object.values(NotificationBounceCode));
export type NotificationBounceCode = (typeof NotificationBounceCode)[keyof typeof NotificationBounceCode];

/** How long a notice is kept: a TTL index on `expiresAt` purges it (read or not). */
export const NOTIFICATION_RETENTION_DAYS = 90;
const RETENTION_MS = NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface NewAgentNotification {
  readonly id: string;
  readonly recipientId: string;
  readonly kind: NotificationKind;
  /** The ticket the notice is about; `null` only for an account notice (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`, `MAINTENANCE_DUE`, `INCIDENT_DRAFTED`, `PERSONAL_DATA_REQUEST_DUE`, `PERSONAL_DATA_ERASURE`), with `ticketNumber` and `productId`. */
  readonly ticketId: string | null;
  /** The human number of the ticket (`IBU-1042`, ADR-0018): what the bell shows. Not personal data. */
  readonly ticketNumber: string | null;
  readonly productId: string | null;
  /** The clock of an SLA notice (`SLA_AT_RISK`, `SLA_BREACHED`); `null` for every other kind. */
  readonly slaClock: NotificationSlaClock | null;
  /**
   * ADR-0140 §4: when the level clock of an `ESCALATION_SLA_AT_RISK` / `ESCALATION_SLA_BREACHED` notice is (or was) due, as it was when the notice was made: the notice
   * does not know its escalation, so the direct message reads it here. `null` (or absent, on notices stored before it) for every other kind. Never exposed over HTTP.
   */
  readonly slaDueAt?: Date | null;
  /** Why the reply of a `REPLY_BOUNCED` notice bounced; `null` for every other kind. */
  readonly bounceCode: NotificationBounceCode | null;
  /** The event that caused it: one notice per recipient and event (the dedupe key, next to the inbox of the handler). */
  readonly sourceEventId: string;
  /**
   * The rule of an `AUTOMATION_NOTICE` (ADR-0085 §3, §5): its id, its name and the text its admin wrote for the agents, as they were when it ran (the bell shows
   * «Automatización: <name>»). Configuration of the product, never a customer's or an agent's words. `null` for every other kind.
   */
  readonly automation?: AutomationNoticeFacts | null;
  /** ADR-0086 §7: the rating value of a `SATISFACTION_LOW_RATING` notice; `null` (or absent) for every other kind. */
  readonly satisfactionRating?: number | null;
  /** ADR-0086 §5: the scale of that rating (the bell says a thumbs-down as «bad», not «0»); absent for every other kind and on notices stored before it. */
  readonly satisfactionScale?: SatisfactionScale | null;
  /** ADR-0102 §3.6: where the new name of an `AGENT_RENAMED` notice came from: the provider's slug, or `null` for an admin (never who). Absent for every other kind. */
  readonly rename?: RenameNoticeFacts | null;
  /** ADR-0102 §2.10: why an administrator removed the image of an `AGENT_AVATAR_REMOVED` notice. Absent for every other kind. */
  readonly avatarRemoval?: AvatarRemovalNoticeFacts | null;
  /** ADR-0140 §2: what a `SUBSCRIPTION_TICKET` notice follows and why. Ids and a closed set: the name is read when the bell lists it. Absent for every other kind. */
  readonly subscription?: SubscriptionNoticeFacts | null;
  /** ADR-0154 §2: the origin ticket of an `INTERNAL_REQUEST_ORIGIN_ENDED` notice and how it ended. Ids, the number and a closed set. Absent for every other kind. */
  readonly originEnded?: OriginEndedNoticeFacts | null;
  /** ADR-0173 §2: the maintenance of a `MAINTENANCE_DUE` notice. Absent for every other kind. */
  readonly maintenance?: MaintenanceNoticeFacts | null;
  /** ADR-0173 §6: the draft of an `INCIDENT_DRAFTED` notice. Absent for every other kind. */
  readonly incident?: IncidentNoticeFacts | null;
  /** ADR-0191 §1: the request of a `PERSONAL_DATA_REQUEST_DUE` notice. Absent for every other kind. */
  readonly personalDataRequest?: PersonalDataRequestNoticeFacts | null;
  /** ADR-0191 §4: the erasure of a `PERSONAL_DATA_ERASURE` notice. Absent for every other kind. */
  readonly personalDataErasure?: PersonalDataErasureNoticeFacts | null;
}

/** A few names, and how many more there are. */
export interface NoticeNames {
  readonly names: readonly string[];
  readonly more: number;
}

/** ADR-0173 §6: what fails, as the customers call it, and since when. Never the services that an alert named, which are internal. */
export interface IncidentNoticeFacts {
  readonly bulletinId: string;
  /** None while nobody said what those services affect. */
  readonly components: NoticeNames;
  readonly groups: NoticeNames;
  readonly since: Date;
}

/** ADR-0191 §1: the number and the deadline of a request. Never who asked. */
export interface PersonalDataRequestNoticeFacts {
  readonly requestId: string;
  readonly number: string;
  /** `YYYY-MM-DD`. */
  readonly dueOn: string;
}

/** How an erasure is, a closed set MIRRORED from the notice of the privacy context: it did not start, it stopped, or it finished. */
export const PersonalDataErasureNoticeOutcome = { BLOCKED: 'BLOCKED', STOPPED: 'STOPPED', FINISHED: 'FINISHED' } as const;
export type PersonalDataErasureNoticeOutcome = (typeof PersonalDataErasureNoticeOutcome)[keyof typeof PersonalDataErasureNoticeOutcome];

/** ADR-0191 §4: the request whose erasure needs somebody. Never whose it is. */
export interface PersonalDataErasureNoticeFacts {
  readonly requestId: string;
  readonly number: string;
  readonly outcome: PersonalDataErasureNoticeOutcome;
}

/** ADR-0173 §2: whether a maintenance had to begin or to end. */
export const MaintenanceNoticeMoment = { START: 'START', END: 'END' } as const;
export type MaintenanceNoticeMoment = (typeof MaintenanceNoticeMoment)[keyof typeof MaintenanceNoticeMoment];
export const MAINTENANCE_NOTICE_MOMENTS: readonly MaintenanceNoticeMoment[] = Object.freeze(Object.values(MaintenanceNoticeMoment));

export interface MaintenanceNoticeFacts {
  readonly bulletinId: string;
  /** As the customers read it, when the notice was made. */
  readonly title: string;
  readonly moment: MaintenanceNoticeMoment;
}

/** How the origin ticket of an `INTERNAL_REQUEST_ORIGIN_ENDED` notice ended (ADR-0154 §1), a closed set MIRRORED from ticketing's `OriginEndState` as strings. */
export const OriginEndedNoticeState = { SOLVED: 'SOLVED', CLOSED: 'CLOSED', DISCARDED: 'DISCARDED' } as const;
export type OriginEndedNoticeState = (typeof OriginEndedNoticeState)[keyof typeof OriginEndedNoticeState];
export const ORIGIN_ENDED_NOTICE_STATES: readonly OriginEndedNoticeState[] = Object.freeze(Object.values(OriginEndedNoticeState));

/** ADR-0154 §2: the human number and the product of the origin ticket, and the state it ended in. Never its subject nor its messages (golden rule 7). */
export interface OriginEndedNoticeFacts {
  readonly ticketNumber: string;
  readonly productId: string;
  readonly state: OriginEndedNoticeState;
}

/** ADR-0140 §2: why a follower was told of a ticket: it was opened (`OPENED`), or an existing one was linked to the company they follow (`LINKED`). */
export const SubscriptionNoticeReason = { OPENED: 'OPENED', LINKED: 'LINKED' } as const;
export type SubscriptionNoticeReason = (typeof SubscriptionNoticeReason)[keyof typeof SubscriptionNoticeReason];
export const SUBSCRIPTION_NOTICE_REASONS: readonly SubscriptionNoticeReason[] = Object.freeze(Object.values(SubscriptionNoticeReason));

export interface SubscriptionNoticeFacts {
  /** What the agent follows (mirrors `SubscriptionTarget`; this file keeps its own closed set, as the other facts do). */
  readonly target: 'CONTACT' | 'COMPANY';
  readonly targetId: string;
  readonly reason: SubscriptionNoticeReason;
}

export interface RenameNoticeFacts {
  readonly provider: string | null;
}

/**
 * Why an administrator removed an agent's image (ADR-0102 §2.10), MIRRORED from identity's `AvatarRemovalReason` as strings (this domain imports nothing of another
 * context): a closed set, never text typed by a person (golden rule 7). The contract of `identity.agent-avatar-removed` admits these values only.
 */
export const AvatarRemovalNoticeReason = { INAPPROPRIATE: 'INAPPROPRIATE', IMPERSONATION: 'IMPERSONATION', OTHER: 'OTHER' } as const;
export type AvatarRemovalNoticeReason = (typeof AvatarRemovalNoticeReason)[keyof typeof AvatarRemovalNoticeReason];
export const AVATAR_REMOVAL_NOTICE_REASONS: readonly AvatarRemovalNoticeReason[] = Object.freeze(Object.values(AvatarRemovalNoticeReason));

export interface AvatarRemovalNoticeFacts {
  readonly reason: AvatarRemovalNoticeReason;
}

export interface AutomationNoticeFacts {
  readonly ruleId: string;
  readonly ruleName: string;
  readonly text: string;
}

/**
 * A personal notice of one agent (SP-17). Minimal on purpose (golden rule 7): ids, the number of the ticket and the kind; never a customer's address, a message body
 * or an internal note (golden rule 2), so nothing in it depends on the visibility of a message. An automation notice keeps its rule's text, configuration of
 * the product (ADR-0085 §3), the one of a maintenance its title, which the customers read, and the one of a draft the names of what fails, which they know too
 * (ADR-0173 §2, §6). Whether the agent may still see the ticket is asked when it is read, never stored: a notice of a ticket they lost access to is hidden, not deleted.
 */
export interface AgentNotification extends Omit<NewAgentNotification, 'satisfactionRating'> {
  readonly satisfactionRating: number | null;
  readonly createdAt: Date;
  readonly readAt: Date | null;
  readonly expiresAt: Date;
}

export const AgentNotification = {
  create(input: NewAgentNotification, now: Date): AgentNotification {
    return { ...input, satisfactionRating: input.satisfactionRating ?? null, slaDueAt: input.slaDueAt ?? null, createdAt: now, readAt: null, expiresAt: new Date(now.getTime() + RETENTION_MS) };
  },

  /** Read once: the first instant stays. */
  markRead(notice: AgentNotification, at: Date): AgentNotification {
    return notice.readAt === null ? { ...notice, readAt: at } : notice;
  },
} as const;
