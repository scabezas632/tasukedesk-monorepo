import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** Which mailbox, and its sealed credential: the adapter opens it, uses it, and keeps it nowhere but in memory (ADR-0048 §2). */
export interface MailboxAccess {
  readonly tenantId: TenantId;
  readonly mailboxId: string;
  readonly refreshToken: SealedSecret;
}

/**
 * Why the provider could not do it:
 * - `REVOKED`: the credential no longer opens the mailbox (a password change, a revoked grant, a scope taken away): the mailbox is disconnected.
 * - `UNAVAILABLE`: try later (network, 5xx, 429, quota), at `retryAt` when the provider said when.
 * - `CURSOR_EXPIRED`: the provider no longer keeps the changes since the cursor (Gmail's 404 on an old history id): resynchronize (bounded, ADR-0048 §2).
 * - `NOT_FOUND`: the message is gone (deleted between the change and the read).
 */
export type MailboxFailure =
  | { readonly kind: 'REVOKED' }
  | { readonly kind: 'UNAVAILABLE'; readonly retryAt?: Date }
  | { readonly kind: 'CURSOR_EXPIRED' }
  | { readonly kind: 'NOT_FOUND' };

/** A message the provider refused to send for good (ADR-0048 §9): an invalid recipient, or the message itself. */
export type SendRejection = { readonly kind: 'REJECTED'; readonly reason: 'RECIPIENT_REJECTED' | 'MESSAGE_REJECTED' };

/**
 * Why the provider did not move mail to the trash or say where it is (ADR-0191 §7): `REVOKED` as above; `FORBIDDEN`, the access lacks that permission; `THROTTLED`, it
 * asks to wait; `UNAVAILABLE`, it is down or answered something unknown.
 */
export type MailboxCleanupFailure =
  | { readonly kind: 'REVOKED' }
  | { readonly kind: 'FORBIDDEN' }
  | { readonly kind: 'THROTTLED'; readonly retryAt?: Date }
  | { readonly kind: 'UNAVAILABLE' };

/** A mail of one of the provider's conversations. */
export interface ThreadMail {
  readonly providerMessageId: string;
  /** Without the angle brackets; `null` when the provider shows none. */
  readonly messageIdHeader: string | null;
  readonly trashed: boolean;
}

/** A message that appeared in the mailbox, or whose labels changed so that it must be looked at again (taken out of spam). */
export interface MailboxChange {
  readonly providerMessageId: string;
}

export interface MailboxChanges {
  readonly changes: readonly MailboxChange[];
  /** Where to read from next time. */
  readonly cursor: string;
}

/** A message as the provider holds it: its bytes (RFC 5322) and the provider's own facts about it. */
export interface FetchedMail {
  readonly providerMessageId: string;
  /** The provider's conversation (Gmail's `threadId`): where a reply is sent so it stays in the customer's thread. */
  readonly threadId: string;
  readonly raw: Uint8Array;
  /** The provider's spam verdict (Gmail's `SPAM` label, ADR-0024 `SPAM_VERDICT`). */
  readonly spam: boolean;
  /** The mailbox itself sent it (Gmail's `SENT` label): never intake. */
  readonly sentByMailbox: boolean;
  /** It carries the processed label already (`Tasuke/Procesado`). */
  readonly processed: boolean;
}

/** What the provider kept of a message the mailbox sent: its ids and the `Message-ID` it carries (the provider may have replaced ours, ADR-0048 §8). */
export interface SentMail {
  readonly providerMessageId: string;
  readonly threadId: string;
  /** Without the angle brackets; `null` when the provider shows none. */
  readonly messageIdHeader: string | null;
}

/**
 * The transport of the e-mail adapter (ADR-0048 §1): provider-agnostic, so an IMAP/SMTP adapter can come later. The domain and the use cases of ticketing
 * never see it (golden rule 8): the e-mail context reads with it and translates into ticketing commands, and sends the replies `DeliverReply` hands it.
 */
export interface Mailbox {
  /** Where the mailbox is now and whose it is: the account's address (normalized by the caller) and a cursor from which changes are read. */
  start(access: MailboxAccess): Promise<Result<{ readonly address: string; readonly cursor: string }, MailboxFailure>>;
  /** What changed since `cursor`: new messages, and messages taken out of spam. */
  changesSince(access: MailboxAccess, cursor: string): Promise<Result<MailboxChanges, MailboxFailure>>;
  /** The bounded resynchronization (ADR-0048 §2): the inbox messages of the last `days` days that do not carry the processed label, and a fresh cursor. */
  recent(access: MailboxAccess, days: number): Promise<Result<MailboxChanges, MailboxFailure>>;
  fetch(access: MailboxAccess, providerMessageId: string): Promise<Result<FetchedMail, MailboxFailure>>;
  /** Puts the processed label (`Tasuke/Procesado`) on a message the adapter evaluated, accepted or ignored. */
  markProcessed(access: MailboxAccess, providerMessageId: string): Promise<Result<void, MailboxFailure>>;
  /** Puts the quarantine label (`Tasuke/Error`) on a message intake could not take: it stays in the mailbox for a person, and is not read again. */
  markQuarantined(access: MailboxAccess, providerMessageId: string): Promise<Result<void, MailboxFailure>>;
  /** Sends `raw` (RFC 5322) from the mailbox, in the conversation `threadId` when given. */
  send(access: MailboxAccess, message: { readonly raw: Uint8Array; readonly threadId: string | null }): Promise<Result<SentMail, MailboxFailure | SendRejection>>;
  /** A message the mailbox sent that carries `messageIdHeader` (without angle brackets), if any: how an uncertain attempt is found before sending again (ADR-0048 §9). */
  findSent(access: MailboxAccess, messageIdHeader: string): Promise<Result<Option<SentMail>, MailboxFailure>>;
  /** The provider's facts of a message the mailbox sent, by its id: how the `Message-ID` the provider kept is read after a send. */
  sentMessage(access: MailboxAccess, providerMessageId: string): Promise<Result<SentMail, MailboxFailure>>;
  /** The mails with any of these `Message-ID`s that are not in the trash, spam included. One call: no more than a few dozen ids. */
  findUntrashed(access: MailboxAccess, messageIdHeaders: readonly string[]): Promise<Result<ReadonlyArray<{ readonly providerMessageId: string; readonly threadId: string }>, MailboxCleanupFailure>>;
  /** The mails of a conversation; none when it is not there. */
  thread(access: MailboxAccess, threadId: string): Promise<Result<readonly ThreadMail[], MailboxCleanupFailure>>;
  /** Moves a whole conversation to the trash. What is not there counts as moved. */
  trashThread(access: MailboxAccess, threadId: string): Promise<Result<void, MailboxCleanupFailure>>;
  /** Moves one mail to the trash. What is not there counts as moved. */
  trashMessage(access: MailboxAccess, providerMessageId: string): Promise<Result<void, MailboxCleanupFailure>>;
}
