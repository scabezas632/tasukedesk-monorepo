import type { DiscardReason } from '../domain/ticket-vocabulary.js';

/**
 * The two automatic notices the system port sends (golden rule 1, its two bounded exceptions): the acknowledgement of a new e-mail ticket (ADR-0050) and
 * the notice to an e-mail on a ticket discarded as `NOT_SUPPORT` (ADR-0035 §3-4). Anything else needs its own ADR.
 */
export const SystemNoticeKind = { ACKNOWLEDGEMENT: 'ACKNOWLEDGEMENT', NOT_SUPPORT: 'NOT_SUPPORT' } as const;
export type SystemNoticeKind = (typeof SystemNoticeKind)[keyof typeof SystemNoticeKind];
export const SYSTEM_NOTICE_KINDS: readonly SystemNoticeKind[] = Object.freeze(Object.values(SystemNoticeKind));

/** Why a notice did not leave: a closed set, kept on its record and logged, never an address. */
export const NoticeSkipReason = {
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
} as const;
export type NoticeSkipReason = (typeof NoticeSkipReason)[keyof typeof NoticeSkipReason];

/** What the decision reads of the ticket, its product, the message that caused the notice and the mailboxes. */
export interface SystemNoticeFacts {
  readonly kind: SystemNoticeKind;
  readonly source: string;
  readonly ticketState: 'PRODUCT' | 'PENDING_TRIAGE' | 'DISCARDED';
  readonly discardReason: DiscardReason | null;
  readonly acknowledgementEnabled: boolean;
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
 * Whether a notice may leave, and why not (ADR-0050 §4, ADR-0035 §3-4): only for an e-mail ticket; the acknowledgement only on a product ticket (never in
 * triage, never once discarded) of a product that has it on; the NOT_SUPPORT notice only on a ticket that is still discarded for that reason; both only to an
 * authenticated sender that is neither a machine nor one of our mailboxes, and never through a READ_ONLY mailbox. The e-mail that caused it already passed the
 * automatic-mail filter (ADR-0024): ignored mail opens nothing and joins nothing. The per-address limit is counted apart, last.
 */
export function systemNoticeRefusal(facts: SystemNoticeFacts): NoticeSkipReason | undefined {
  if (facts.source !== 'EMAIL') return NoticeSkipReason.NOT_EMAIL;
  if (facts.kind === SystemNoticeKind.ACKNOWLEDGEMENT) {
    if (facts.ticketState === 'PENDING_TRIAGE') return NoticeSkipReason.IN_TRIAGE;
    if (facts.ticketState === 'DISCARDED') return NoticeSkipReason.TICKET_DISCARDED;
    if (!facts.acknowledgementEnabled) return NoticeSkipReason.DISABLED;
  } else if (facts.ticketState !== 'DISCARDED' || facts.discardReason !== 'NOT_SUPPORT') {
    return NoticeSkipReason.NOT_APPLICABLE;
  }
  if (!facts.senderAuthenticated) return NoticeSkipReason.SENDER_NOT_AUTHENTICATED;
  if (isSystemAddress(facts.recipient)) return NoticeSkipReason.SYSTEM_ADDRESS;
  if (facts.recipientIsMailbox) return NoticeSkipReason.OWN_MAILBOX;
  if (facts.mailboxReadOnly) return NoticeSkipReason.MAILBOX_READ_ONLY;
  return undefined;
}
