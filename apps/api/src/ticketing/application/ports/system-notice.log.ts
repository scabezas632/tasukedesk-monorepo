import type { NoticeSkipReason, SystemNoticeKind } from '../system-notice.policy.js';

export const NoticeStatus = { PENDING: 'PENDING', SENT: 'SENT', SKIPPED: 'SKIPPED', FAILED: 'FAILED' } as const;
export type NoticeStatus = (typeof NoticeStatus)[keyof typeof NoticeStatus];

/** Why a notice that tried to leave never will: the channel refused it, its attempts ran out, or the channel stayed unavailable too long. */
/** `RULE_UNKNOWN`: an automation notice whose record and run name no rule (ADR-0085 §3), so it has no template and cannot be sent. */
export type NoticeFailureReason = 'RECIPIENT_REJECTED' | 'MESSAGE_REJECTED' | 'RETRIES_EXHAUSTED' | 'CHANNEL_UNAVAILABLE' | 'RULE_UNKNOWN';

/**
 * The record of one notice of one ticket (ADR-0050 §4.4: at most one acknowledgement per ticket; ADR-0035 §3: at most one NOT_SUPPORT notice per discarded
 * ticket; ADR-0053 §4.3: at most one escalation notice per escalation window). Ids, a status and a closed reason: no address, no text.
 */
export interface SystemNoticeRecord {
  readonly id: string;
  readonly ticketId: string;
  readonly kind: SystemNoticeKind;
  /**
   * The escalation window it belongs to (ADR-0053 §5: the id of the escalation that opened it), or the key of the rule's run of an automation notice (one per
   * rule and event, ADR-0085 §3); `null` for the notices that are once per ticket.
   */
  readonly windowKey: string | null;
  /**
   * ADR-0085 §3: the rule of an automation notice, whose template it sends and which its sent event names; `null` for the other kinds, and for an automation
   * notice recorded before records named their rule (its run's rule stands for it then).
   */
  readonly ruleId: string | null;
  /**
   * ADR-0085 §9: an automation notice of a rule that runs on «escalation created», which stands for the ADR-0053 escalation notice: counted with the
   * escalation notices of its ticket (`lastSentAt`, `uncertainOther`). `false` for every other notice.
   */
  readonly onEscalation: boolean;
  readonly productId: string;
  readonly status: NoticeStatus;
  readonly reason: NoticeSkipReason | NoticeFailureReason | null;
  /** Whether it was counted in the per-address limit: counted once, whatever the attempts. */
  readonly admitted: boolean;
  /** Runs that handed it to the channel: after the first, an attempt may have left. */
  readonly handedOver: number;
  /** Since when it waits for its channel (no connected mailbox, no sealing key): the hour it may wait is counted from here (ADR-0050 §5). `null` until it waits. */
  readonly waitingSince: Date | null;
  readonly createdAt: Date;
}

export type NoticeChange =
  | { readonly status: 'SENT'; readonly at: Date }
  | { readonly status: 'SKIPPED'; readonly reason: NoticeSkipReason; readonly at: Date }
  | { readonly status: 'FAILED'; readonly reason: NoticeFailureReason; readonly at: Date };

export interface OpenNotice {
  readonly id: string;
  readonly ticketId: string;
  readonly kind: SystemNoticeKind;
  readonly productId: string;
  readonly at: Date;
  /** The escalation window of an escalation notice, the run key of an automation notice, or the survey id of a satisfaction notice; absent (`null`) for the once-per-ticket kinds. */
  readonly windowKey?: string | null;
  /** The rule of an automation notice; absent (`null`) for the others. Written with the record only: a record that is already there keeps its own. */
  readonly ruleId?: string | null;
  /** An automation notice that stands for the escalation notice (`SystemNoticeRecord.onEscalation`). Written with the record only, like its rule. */
  readonly onEscalation?: boolean;
}

/**
 * The notices of the organization in progress (ticketing), one per ticket, kind and window. `open` is the conditional write that makes a notice unique: the
 * first call for a ticket, a kind and a window (none for the once-per-ticket notices) writes it PENDING, any later one answers what is there. Every other change
 * applies only to a PENDING record, so a settled notice never moves again.
 */
export interface SystemNoticeLog {
  open(input: OpenNotice): Promise<SystemNoticeRecord>;
  /** The record for a ticket, kind and window when one was opened (ADR-0086: satisfaction surveys key by `surveyId`). */
  recordOf(ticketId: string, kind: SystemNoticeKind, windowKey: string | null): Promise<SystemNoticeRecord | undefined>;
  /**
   * When a notice of this kind last left for the ticket (the latest SENT record), or `undefined` when none did (ADR-0053 §4.4). `ESCALATION_NOTICE` counts
   * the automation notices that stand for it (`onEscalation`) as well (ADR-0085 §9).
   */
  lastSentAt(ticketId: string, kind: SystemNoticeKind): Promise<Date | undefined>;
  /**
   * Whether another notice of this kind for the ticket than `exceptId`, opened at or after `since`, may have left without an answer: still PENDING, handed
   * over at least once. An older one is not counted: its attempts are over, and a run that died with it must not silence the ticket for good.
   * `ESCALATION_NOTICE` counts the automation notices that stand for it (`onEscalation`) as well.
   */
  uncertainOther(ticketId: string, kind: SystemNoticeKind, exceptId: string, since: Date): Promise<boolean>;
  /**
   * The records of the ticket of this kind opened at or after `since`, of the rule `ruleId` only when it is given (an automation notice). ADR-0085 §9: an old
   * notice and the pre-created rule that replaced it read each other's.
   */
  recordsOf(ticketId: string, kind: SystemNoticeKind, since: Date, ruleId?: string): Promise<SystemNoticeRecord[]>;
  /** Marks it counted in the per-address limit. False when it is no longer PENDING. */
  admit(id: string): Promise<boolean>;
  /** Counts one more hand-over to the channel. False when it is no longer PENDING. */
  handOver(id: string): Promise<boolean>;
  /** It waits for its channel: the first instant is kept, a later one changes nothing. The instant it waits since; `undefined` when it is no longer PENDING. */
  waitForChannel(id: string, at: Date): Promise<Date | undefined>;
  /** Settles it. False when it was no longer PENDING (another run settled it first). */
  settle(id: string, change: NoticeChange): Promise<boolean>;
}

/** What the quota answers: a place was reserved for the notice (or it already held one), the limit is reached, or it cannot count (no sealing key). */
export type QuotaAnswer = 'RESERVED' | 'LIMITED' | 'UNAVAILABLE';

export interface QuotaPlace {
  readonly productId: string;
  readonly kind: SystemNoticeKind;
  /** ADR-0085 §3: the rule of an automation notice, counted apart from the other rules as each kind is; absent for the other kinds. */
  readonly scope?: string;
  /** PERSONAL DATA: kept only as a keyed hash (HMAC), never recoverable from the store. */
  readonly recipient: string;
  /** The notice that takes the place: a run that reserves again takes no second one. */
  readonly noticeId: string;
}

/**
 * ADR-0050 §4.5: at most `limit` notices of a kind per recipient and product in `windowMs`, counted in Mongo so that several replicas share it. `reserve` decides
 * and takes the place in one atomic step, idempotent per notice; `release` gives back the place of a notice that never left, so a failure consumes nothing.
 */
export interface SystemNoticeQuota {
  reserve(input: QuotaPlace & { readonly at: Date }): Promise<QuotaAnswer>;
  release(input: QuotaPlace): Promise<void>;
}

/** A bug of the wiring, never input: a limit that cannot count. */
export function assertQuotaOptions(options: { readonly limit: number; readonly windowMs: number }): void {
  if (!Number.isInteger(options.limit) || options.limit < 1) throw new RangeError('A notice quota allows at least one notice, a whole number');
  if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) throw new RangeError('A notice quota counts over a positive window');
}

/** The addresses of the installation's support mailboxes (ADR-0048 §5): a notice never answers one. Implemented by the e-mail context; without it, none. */
export interface SupportAddressDirectory {
  /** Whether `address` (normalized, without a subaddress) is a mailbox of any organization of the installation. */
  isMailboxAddress(address: string): Promise<boolean>;
}
