import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/**
 * ADR-0140 §3, §4: what the Slack context knows of a stored notice to tell it as a direct message. Facts only: the kind (as the notifications context names it), the
 * ticket's number and id, the clock and due time of an SLA notice, the rule of an automation notice, what a subscription notice follows, which maintenance is due and which
 * draft an alert left. Never a message text, an internal note, the title of a bulletin or what it is about, a custom field value or anything of the customer (golden rules 2 and 7).
 */
export interface DirectMessageNotice {
  readonly id: string;
  readonly kind: string;
  /** `null` only for an account notice (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`, `MAINTENANCE_DUE`, `INCIDENT_DRAFTED`, `PERSONAL_DATA_REQUEST_DUE`, `PERSONAL_DATA_ERASURE`). */
  readonly ticketId: string | null;
  readonly ticketNumber: string | null;
  readonly productId: string | null;
  /** The clock of an SLA notice (`FIRST_RESPONSE`, `RESOLUTION`, `TAKE`, `RESOLVE`); `null` for every other kind. */
  readonly slaClock: string | null;
  /** When that clock reaches (or reached) its target, when the notifications context knows it; `null` otherwise. */
  readonly slaDueAt: Date | null;
  /** The rule of an `AUTOMATION_NOTICE`: configuration of the product, never a customer's or an agent's words. */
  readonly automation: { readonly ruleName: string; readonly text: string } | null;
  /**
   * What a `SUBSCRIPTION_TICKET` notice follows and why. `current`: the ticket still has that contact or company now, so the message may name it from the ticket;
   * otherwise it says the ticket number (a ticket that moved to another company never names that one as the followed).
   */
  readonly subscription: { readonly target: 'CONTACT' | 'COMPANY'; readonly targetId: string; readonly reason: 'OPENED' | 'LINKED'; readonly current: boolean } | null;
  /** The bulletin of a `MAINTENANCE_DUE` notice (ADR-0173 §2), and whether it had to begin or to end. */
  readonly maintenance: { readonly bulletinId: string; readonly moment: 'START' | 'END' } | null;
  /** The draft of an `INCIDENT_DRAFTED` notice (ADR-0173 §6). */
  readonly incident: { readonly bulletinId: string } | null;
  /** The request of a `PERSONAL_DATA_REQUEST_DUE` or `PERSONAL_DATA_ERASURE` notice (ADR-0191), to open it: never its number, its deadline nor how its erasure goes. */
  readonly personalData: { readonly requestId: string } | null;
}

/**
 * Application port, asked of the notifications context (it owns the notices and what an agent still sees): the notice of an agent, and whether the agent still
 * sees its ticket now. The agent's roles and teams are read now, never taken from the time of the notice (golden rule 9).
 */
export interface NoticesForDirectMessage {
  /** `undefined` for another agent's notice, one that expired or is unknown. */
  noticeOf(recipientId: string, noticeId: string): Promise<DirectMessageNotice | undefined>;
  /** False for a deactivated or unknown agent and for a ticket the agent no longer sees. */
  agentSeesTicket(tenantId: TenantId, agentId: string, ticketId: string): Promise<boolean>;
}
