import type { SystemNoticeKind } from '../system-notice.policy.js';

/**
 * One automatic notice handed to the system notice port (golden rule 1, its two bounded exceptions: ADR-0050 and ADR-0035 §4). Its text is a template the use
 * case filled with the allowed fields only: never the body of a message, the name of an agent nor an internal note (golden rules 1 and 2). The address is the
 * ticket's contact, the one personal datum an e-mail cannot leave without.
 */
export interface OutboundSystemNotice {
  /** Stable across every attempt of this notice: a channel that cannot tell whether an earlier attempt left looks it up by this id before sending again. */
  readonly noticeId: string;
  readonly kind: SystemNoticeKind;
  readonly ticketId: string;
  readonly productId: string;
  /**
   * The ticket number for the `Message-ID` and the subaddressed `Reply-To` (ADR-0050 §5), as a reply carries them; `null` for the NOT_SUPPORT notice, which
   * points to no ticket the customer could write to.
   */
  readonly ticketNumber: string | null;
  /** `Re:` the customer's own subject (the acknowledgement, ADR-0050 §2), or a fixed one (the NOT_SUPPORT notice, ADR-0035 §4: no content of the ticket). */
  readonly subject: { readonly kind: 'REPLY_TO'; readonly customerSubject: string | null } | { readonly kind: 'FIXED'; readonly text: string };
  /** PERSONAL DATA when the template names the subject; never logged. */
  readonly text: string;
  /** The `PRODUCT_ONLY` sender name of ADR-0048 §8 (the owner team's name): a notice represents no agent. */
  readonly senderName: string;
  readonly to: { readonly displayName: string; readonly email: string };
  /** True when an earlier attempt may have reached the channel: look it up by `noticeId` before sending. */
  readonly previousAttemptUncertain: boolean;
  /** Where the e-mail that caused it lives (ADR-0048 §8): the provider's threads of the ticket, and the `Message-ID` it answers. */
  readonly thread: {
    readonly threads: ReadonlyArray<{ readonly mailboxId: string; readonly threadId: string }>;
    readonly inReplyTo: string | null;
    readonly references: readonly string[];
  };
}

/** What the channel did, as for a reply (ADR-0048 §9): `UNAVAILABLE` waits without spending an attempt, `TRANSIENT_FAILURE` spends one. */
export type SystemNoticeOutcome =
  | { readonly kind: 'SENT'; readonly emailMessageId?: string }
  | { readonly kind: 'TRANSIENT_FAILURE'; readonly retryAt?: Date }
  | { readonly kind: 'PERMANENT_FAILURE'; readonly reason: 'RECIPIENT_REJECTED' | 'MESSAGE_REJECTED' }
  | { readonly kind: 'UNAVAILABLE'; readonly until?: Date };

/**
 * The system notice port (ADR-0035 §4, ADR-0050 §5-6), apart from the replies' port: only `SendSystemNotice` holds it (an architecture test checks the
 * imports). Implemented by the e-mail adapter, which sends in the thread of the e-mail with `Auto-Submitted: auto-replied` and `X-Auto-Response-Suppress: All`;
 * until a mailbox exists, by `NotConfiguredSystemNoticeChannel`.
 */
export interface SystemNoticeChannel {
  deliver(notice: OutboundSystemNotice): Promise<SystemNoticeOutcome>;
}
