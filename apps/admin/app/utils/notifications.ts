import type { AgentNotification, NotificationSlaClock } from '@tasuke/sdk';
import { ticketPath } from './ticket-links';

/** A notice as the bell shows it. The words of each kind come from i18n (`shell.notifications.kind.<KIND>`); the API sends no text but a rule's notice's. */
export interface BellItem {
  readonly id: string;
  readonly kind: string;
  readonly ticketNumber: string;
  /** The name of the ticket's product among the agent's products; empty when the panel does not know it. */
  readonly productName: string;
  readonly createdAt: string;
  readonly read: boolean;
  /** ADR-0058 §5: the target an SLA notice is about; absent for every other kind. */
  readonly slaClock?: NotificationSlaClock;
  /** ADR-0061 §7: why the reply of a `REPLY_BOUNCED` notice bounced; absent for every other kind. */
  readonly bounceCode?: string;
  /** ADR-0085 §3: the rule of an `AUTOMATION_NOTICE` and the text its admin wrote, the one notice that carries one; absent for every other kind. */
  readonly automation?: { readonly ruleName: string; readonly text: string };
  /** ADR-0086 §7: the rating of a `SATISFACTION_LOW_RATING` notice; absent for every other kind. */
  readonly satisfactionRating?: number;
  /** ADR-0086 §5: the scale of that rating, so the bell says a thumbs-down as «Mal», not «0»; absent for every other kind and on older notices. */
  readonly satisfactionScale?: string;
}

/** How often the bell asks for the unread count while the tab is visible (SP-17). Polling the API, which reads MongoDB, works whatever replica answers. */
export const NOTIFICATION_POLL_MS = 30_000;

/** The number on the badge: nothing when nothing is unread, and `99+` past 99. */
export function badgeText(count: number | null): string {
  if (count === null || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function bellItems(notices: readonly AgentNotification[], products: ReadonlyArray<{ readonly id: string; readonly name: string }>): BellItem[] {
  return notices.map((notice) => ({
    id: notice.id,
    kind: notice.kind,
    ticketNumber: notice.ticketNumber,
    productName: products.find((product) => product.id === notice.productId)?.name ?? '',
    createdAt: notice.createdAt,
    read: notice.readAt !== null,
    ...(notice.slaClock == null ? {} : { slaClock: notice.slaClock }),
    ...(notice.bounceCode == null ? {} : { bounceCode: notice.bounceCode }),
    ...(notice.automation == null ? {} : { automation: { ruleName: notice.automation.ruleName, text: notice.automation.text } }),
    ...(notice.satisfactionRating == null ? {} : { satisfactionRating: notice.satisfactionRating }),
    ...(notice.satisfactionScale == null ? {} : { satisfactionScale: notice.satisfactionScale }),
  }));
}

/** The notices about an escalation of the ticket (ADR-0055, ADR-0056 §2, and its level targets, ADR-0058 §6): they open the ticket with its escalations in view. */
const ESCALATION_KINDS: ReadonlySet<string> = new Set([
  'ESCALATION_OPENED',
  'ESCALATION_INFORMATION_REQUESTED',
  'ESCALATION_RESOLVED',
  'ESCALATION_RETURNED',
  'ESCALATION_SLA_AT_RISK',
  'ESCALATION_SLA_BREACHED',
  // ADR-0071 §5, §9: assigned to the agent, taken from them, released back to their team.
  'ESCALATION_ASSIGNED',
  'ESCALATION_UNASSIGNED',
  'ESCALATION_RELEASED',
]);

/** Where a notice takes the agent: its ticket in the inbox; an escalation notice, the ticket with its escalations in view. */
export const ticketPathOf = (notice: Pick<AgentNotification, 'ticketId' | 'kind'>): string => ticketPath(notice.ticketId, { escalations: ESCALATION_KINDS.has(notice.kind) });

/** Whether the unread count grew from a count the bell already knew: only news is announced, never the first read of a page load. */
export const grewFrom = (before: number | null, after: number | null): boolean => before !== null && after !== null && after > before;
