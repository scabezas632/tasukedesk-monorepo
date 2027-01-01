import type { StatusCategory } from '../../shared/kernel/status-category.js';
import type { DiscardReason } from '../domain/ticket-vocabulary.js';

/**
 * The automatic notices the system port sends (golden rule 1 as ADR-0085 §6 rewrote it): the acknowledgement of a new e-mail ticket (ADR-0050), the notice to
 * an e-mail on a ticket discarded as `NOT_SUPPORT` (ADR-0035 §3-4, fixed), the notice that the ticket was escalated (ADR-0053) and the notice of a rule of the
 * product (ADR-0085 §3: its admin's template with the allowed fields only). Anything else needs its own ADR.
 */
export const SystemNoticeKind = {
  ACKNOWLEDGEMENT: 'ACKNOWLEDGEMENT',
  NOT_SUPPORT: 'NOT_SUPPORT',
  ESCALATION_NOTICE: 'ESCALATION_NOTICE',
  AUTOMATION_NOTICE: 'AUTOMATION_NOTICE',
  /** ADR-0086 §2: the CSAT notice; never a reply to the customer. */
  SATISFACTION_SURVEY: 'SATISFACTION_SURVEY',
} as const;
export type SystemNoticeKind = (typeof SystemNoticeKind)[keyof typeof SystemNoticeKind];
export const SYSTEM_NOTICE_KINDS: readonly SystemNoticeKind[] = Object.freeze(Object.values(SystemNoticeKind));

/** Why a notice did not leave: a closed set, kept on its record and logged, never an address. */
export const NoticeSkipReason = {
  /** ADR-0191 §5: the data of the ticket are frozen, so nothing is sent by itself. */
  DATA_FROZEN: 'DATA_FROZEN',
  DISABLED: 'DISABLED',
  NOT_EMAIL: 'NOT_EMAIL',
  IN_TRIAGE: 'IN_TRIAGE',
  TICKET_DISCARDED: 'TICKET_DISCARDED',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
  SENDER_NOT_AUTHENTICATED: 'SENDER_NOT_AUTHENTICATED',
  SYSTEM_ADDRESS: 'SYSTEM_ADDRESS',
  OWN_MAILBOX: 'OWN_MAILBOX',
  MAILBOX_READ_ONLY: 'MAILBOX_READ_ONLY',
  RATE_LIMITED: 'RATE_LIMITED',
  /** ADR-0053 §4.6: the escalated ticket is in a SOLVED or CLOSED status when the notice runs. */
  TICKET_RESOLVED: 'TICKET_RESOLVED',
  /** ADR-0053 §4.5: every escalation of the window was closed during the grace wait (or a later window replaced it). */
  WINDOW_CLOSED: 'WINDOW_CLOSED',
  /** ADR-0053 §4.4: the ticket had an escalation notice in the last 24 hours. */
  NOTIFIED_RECENTLY: 'NOTIFIED_RECENTLY',
  /**
   * ADR-0085 §9: an old acknowledgement or escalation notice and the pre-created rule that replaced it both ran for one occasion (a process of the previous
   * release scheduled both); the other one left, or was opened first.
   */
  SUPERSEDED: 'SUPERSEDED',
  /** ADR-0145 §3: the notice asks for the missing fields and the ticket misses none the customer can answer. */
  NO_MISSING_FIELDS: 'NO_MISSING_FIELDS',
  /** ADR-0145 §3: every field the ticket misses was already asked for in it; a rule by time may ask again. */
  ALREADY_REQUESTED: 'ALREADY_REQUESTED',
  /** ADR-0145 §5: the notice carries the link to complete them, and the installation has no sealing key to sign one. */
  LINK_UNAVAILABLE: 'LINK_UNAVAILABLE',
} as const;
export type NoticeSkipReason = (typeof NoticeSkipReason)[keyof typeof NoticeSkipReason];

/** What the decision reads of the ticket, its product, the message that caused the notice and the mailboxes. */
export interface SystemNoticeFacts {
  readonly kind: SystemNoticeKind;
  /** The data of the ticket are frozen (ADR-0191 §5). */
  readonly frozen: boolean;
  readonly source: string;
  readonly ticketState: 'PRODUCT' | 'PENDING_TRIAGE' | 'DISCARDED';
  readonly discardReason: DiscardReason | null;
  readonly acknowledgementEnabled: boolean;
  readonly escalationNoticeEnabled: boolean;
  /** ADR-0086 §2: only `SATISFACTION_SURVEY` reads it. */
  readonly satisfactionSurveyEnabled: boolean;
  /** The rule of an automation notice is still on and still sends a notice to the customer (ADR-0085 §3). Only that notice reads it. */
  readonly automationNoticeEnabled: boolean;
  /**
   * ADR-0085 §9: the automation notice is of a rule that runs on «escalation created», so it stands for the escalation notice and keeps its guards (ADR-0053
   * §4.3-4.6). Only that notice reads it.
   */
  readonly automationOnEscalation: boolean;
  /** The category of the ticket's status, `null` without one (triage). Only the escalation notice (and a rule's that stands for it) reads it. */
  readonly statusCategory: StatusCategory | null;
  /** The escalation window this notice belongs to is still the ticket's open window (ADR-0053 §4.3, §4.5). Only the escalation notice reads it. */
  readonly escalationWindowOpen: boolean;
  /** An escalation notice of the ticket was sent within the last 24 hours (ADR-0053 §4.4). Only the escalation notice reads it. */
  readonly notifiedRecently: boolean;
  /** SPF or DKIM aligned with `From` on the e-mail that caused the notice (ADR-0048 §4). */
  readonly senderAuthenticated: boolean;
  /** PERSONAL DATA: read here, never kept by the decision nor logged. */
  readonly recipient: string;
  /** The recipient is one of the support mailboxes of the installation (ADR-0048 §5: Tasuke never answers itself). */
  readonly recipientIsMailbox: boolean;
  /** The ticket's mailbox is READ_ONLY (ADR-0048 P13): it never sends. */
  readonly mailboxReadOnly: boolean;
}

/**
 * The local parts of addresses that are machines, not people (ADR-0050 §4.3): `noreply` and its spellings, `mailer-daemon`, `postmaster`, `bounce(s)`, alone or
 * followed by a separator (`noreply-billing`, `bounces+tag`). Something that is not an address at all is refused as well.
 */
const SYSTEM_LOCAL_PART = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer[-_.]?daemon|postmaster|bounces?)(?:[-_.+].*)?$/;

export function isSystemAddress(address: string): boolean {
  const at = address.lastIndexOf('@');
  if (at <= 0) return true;
  return SYSTEM_LOCAL_PART.test(address.slice(0, at).trim().toLowerCase());
}

/**
 * Whether a notice may leave, and why not (ADR-0050 §4, ADR-0035 §3-4, ADR-0053 §4): never while the data of the ticket are frozen (ADR-0191 §5); only for an e-mail ticket; the acknowledgement only on a product ticket
 * (never in triage, never once discarded) of a product that has it on; the NOT_SUPPORT notice only on a ticket that is still discarded for that reason; the
 * escalation notice only on a product ticket that is neither discarded nor SOLVED or CLOSED, of a product that has it on, while its escalation window is still
 * open and when the ticket had none in the last 24 hours; a rule's notice on a product ticket, neither in triage nor discarded, while its rule still sends
 * it (ADR-0085 §3: the rule decides when, by its trigger and conditions), and with the escalation notice's guards when the rule runs on «escalation
 * created» (ADR-0085 §9); all only to an authenticated sender that is neither a machine nor one of our mailboxes, and never
 * through a READ_ONLY mailbox. The e-mail that caused it already passed the automatic-mail filter (ADR-0024): ignored mail opens nothing and joins nothing.
 * The per-address limit is counted apart, last.
 */
export function systemNoticeRefusal(facts: SystemNoticeFacts): NoticeSkipReason | undefined {
  if (facts.frozen) return NoticeSkipReason.DATA_FROZEN;
  if (facts.source !== 'EMAIL') return NoticeSkipReason.NOT_EMAIL;
  if (facts.kind !== SystemNoticeKind.NOT_SUPPORT) {
    if (facts.ticketState === 'PENDING_TRIAGE') return NoticeSkipReason.IN_TRIAGE;
    if (facts.ticketState === 'DISCARDED') return NoticeSkipReason.TICKET_DISCARDED;
    if (facts.kind === SystemNoticeKind.ACKNOWLEDGEMENT && !facts.acknowledgementEnabled) return NoticeSkipReason.DISABLED;
    if (facts.kind === SystemNoticeKind.AUTOMATION_NOTICE && !facts.automationNoticeEnabled) return NoticeSkipReason.DISABLED;
    if (facts.kind === SystemNoticeKind.ESCALATION_NOTICE && !facts.escalationNoticeEnabled) return NoticeSkipReason.DISABLED;
    if (facts.kind === SystemNoticeKind.SATISFACTION_SURVEY && !facts.satisfactionSurveyEnabled) return NoticeSkipReason.DISABLED;
    if (facts.kind === SystemNoticeKind.ESCALATION_NOTICE || (facts.kind === SystemNoticeKind.AUTOMATION_NOTICE && facts.automationOnEscalation)) {
      const refusal = escalationRefusal(facts);
      if (refusal !== undefined) return refusal;
    }
  } else if (facts.ticketState !== 'DISCARDED' || facts.discardReason !== 'NOT_SUPPORT') {
    return NoticeSkipReason.NOT_APPLICABLE;
  }
  if (!facts.senderAuthenticated) return NoticeSkipReason.SENDER_NOT_AUTHENTICATED;
  if (isSystemAddress(facts.recipient)) return NoticeSkipReason.SYSTEM_ADDRESS;
  if (facts.recipientIsMailbox) return NoticeSkipReason.OWN_MAILBOX;
  if (facts.mailboxReadOnly) return NoticeSkipReason.MAILBOX_READ_ONLY;
  return undefined;
}

/** ADR-0053 §4.3-4.6: what only the escalation notice asks, in that order, and the notice of a rule that runs on «escalation created» (ADR-0085 §9). */
function escalationRefusal(facts: SystemNoticeFacts): NoticeSkipReason | undefined {
  if (facts.statusCategory === 'SOLVED' || facts.statusCategory === 'CLOSED') return NoticeSkipReason.TICKET_RESOLVED;
  if (!facts.escalationWindowOpen) return NoticeSkipReason.WINDOW_CLOSED;
  if (facts.notifiedRecently) return NoticeSkipReason.NOTIFIED_RECENTLY;
  return undefined;
}
