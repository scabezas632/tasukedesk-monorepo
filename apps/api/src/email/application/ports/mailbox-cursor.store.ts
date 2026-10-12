import type { Option } from '../../../shared/kernel/result.js';

/** Where the poller of a mailbox is: the provider's cursor (Gmail's `historyId`) and when it last read the mailbox through. */
export interface MailboxSyncState {
  readonly cursor: string;
  readonly lastSyncAt: Date;
}

/**
 * The poller's own state per mailbox (ADR-0048 §2), kept apart from the mailbox aggregate: it moves every few seconds, and editing a mailbox must never race it.
 * In the organization of the work in progress.
 */
export interface MailboxCursorStore {
  get(mailboxId: string): Promise<Option<MailboxSyncState>>;
  save(mailboxId: string, state: MailboxSyncState): Promise<void>;
  /** The last read of every mailbox of the organization, for the panel. */
  lastSyncOf(mailboxIds: readonly string[]): Promise<ReadonlyMap<string, Date>>;
}
