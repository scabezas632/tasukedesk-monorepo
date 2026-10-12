import type { NoticeSkipReason, SystemNoticeKind } from '../system-notice.policy.js';

export const NoticeStatus = { PENDING: 'PENDING', SENT: 'SENT', SKIPPED: 'SKIPPED', FAILED: 'FAILED' } as const;
export type NoticeStatus = (typeof NoticeStatus)[keyof typeof NoticeStatus];

/** Why a notice that tried to leave never will: the channel refused it, its attempts ran out, or the channel stayed unavailable too long. */
export type NoticeFailureReason = 'RECIPIENT_REJECTED' | 'MESSAGE_REJECTED' | 'RETRIES_EXHAUSTED' | 'CHANNEL_UNAVAILABLE';

/**
 * The record of one notice of one ticket (ADR-0050 §4.4: at most one acknowledgement per ticket; ADR-0035 §3: at most one NOT_SUPPORT notice per discarded
 * ticket). Ids, a status and a closed reason: no address, no text.
 */
export interface SystemNoticeRecord {
  readonly id: string;
  readonly ticketId: string;
  readonly kind: SystemNoticeKind;
  readonly productId: string;
  readonly status: NoticeStatus;
  readonly reason: NoticeSkipReason | NoticeFailureReason | null;
  /** Whether it was counted in the per-address limit: counted once, whatever the attempts. */
  readonly admitted: boolean;
  /** Runs that handed it to the channel: after the first, an attempt may have left. */
  readonly handedOver: number;
  readonly createdAt: Date;
}

export type NoticeChange =
  | { readonly status: 'SENT'; readonly at: Date }
  | { readonly status: 'SKIPPED'; readonly reason: NoticeSkipReason; readonly at: Date }
  | { readonly status: 'FAILED'; readonly reason: NoticeFailureReason; readonly at: Date };

/**
 * The notices of the organization in progress (ticketing), one per ticket and kind. `open` is the conditional write that makes a notice unique: the first call
 * for a ticket and a kind writes it PENDING, any later one answers what is there. Every other change applies only to a PENDING record, so a settled notice
 * never moves again.
 */
export interface SystemNoticeLog {
  open(input: { readonly id: string; readonly ticketId: string; readonly kind: SystemNoticeKind; readonly productId: string; readonly at: Date }): Promise<SystemNoticeRecord>;
  /** Marks it counted in the per-address limit. False when it is no longer PENDING. */
  admit(id: string): Promise<boolean>;
  /** Counts one more hand-over to the channel. False when it is no longer PENDING. */
  handOver(id: string): Promise<boolean>;
  /** Settles it. False when it was no longer PENDING (another run settled it first). */
  settle(id: string, change: NoticeChange): Promise<boolean>;
}

/**
 * ADR-0050 §4.5: at most `limit` notices of a kind per recipient and product in `windowMs`, counted in Mongo so that several replicas share it. `admit` decides and
 * counts in one step; the address is kept only as a keyed hash.
 */
export interface SystemNoticeQuota {
  admit(input: { readonly productId: string; readonly kind: SystemNoticeKind; readonly recipient: string; readonly at: Date }): Promise<boolean>;
}

/** The addresses of the installation's support mailboxes (ADR-0048 §5): a notice never answers one. Implemented by the e-mail context; without it, none. */
export interface SupportAddressDirectory {
  /** Whether `address` (normalized, without a subaddress) is a mailbox of any organization of the installation. */
  isMailboxAddress(address: string): Promise<boolean>;
}
