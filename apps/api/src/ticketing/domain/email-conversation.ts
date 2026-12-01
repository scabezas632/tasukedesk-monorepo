import { isCanonicalUuid } from '../../shared/kernel/uuid.js';

const normalizedAddress = (address: string): string => address.trim().toLowerCase();

/** At most this many addresses take part in the conversation of one ticket: an e-mail with more recipients keeps the first ones. */
export const MAX_PARTICIPANTS = 50;

/** The conversation of the provider a mailbox keeps the ticket's mail in (Gmail's `threadId`): where a reply from that mailbox is sent. */
export interface MailboxThread {
  readonly mailboxId: string;
  readonly threadId: string;
}

export interface EmailConversationSnapshot {
  /** The ticket's id: one conversation per ticket. */
  readonly id: string;
  readonly version: number;
  /**
   * PERSONAL DATA (ADR-0048 §4, stored under `pii`): the addresses that were in `To` or `Cc` of an accepted customer e-mail, the mailboxes excepted. With the
   * ticket's contact, they are who may write on the ticket by e-mail, and the `Cc` of a reply (§8).
   */
  readonly participants: readonly string[];
  /** Whether the e-mail that opened the ticket came from an authenticated sender (SPF or DKIM aligned with `From`); the panel marks it otherwise. */
  readonly senderAuthenticated: boolean;
  /** The provider's conversation of the ticket in each mailbox it came through, the latest first. */
  readonly threads: readonly MailboxThread[];
}

/**
 * The e-mail side of a ticket (ADR-0048 §4, §8): who takes part in it, whether the sender that opened it was authenticated, and where its mail lives in each
 * mailbox. Kept apart from the ticket: it is the channel's bookkeeping, it never moves the ticket and it records no event (its content is personal data).
 */
export class EmailConversation {
  private constructor(private state: EmailConversationSnapshot) {}

  static start(input: { readonly ticketId: string; readonly participants: readonly string[]; readonly senderAuthenticated: boolean; readonly thread: MailboxThread }): EmailConversation {
    if (!isCanonicalUuid(input.ticketId)) throw new Error('A conversation belongs to a ticket'); // a bug of the caller
    const conversation = new EmailConversation({ id: input.ticketId, version: 0, participants: [], senderAuthenticated: input.senderAuthenticated, threads: [] });
    conversation.join(input.participants, input.thread);
    return conversation;
  }

  /**
   * The conversation of a ticket imported from another help desk (ADR-0078 §6): nobody in copy and no thread in any mailbox yet, so the first reply starts one
   * in the product's mailbox. Its sender counts as authenticated: the import is the operator's, never an e-mail Tasuke received.
   */
  static imported(input: { readonly ticketId: string }): EmailConversation {
    if (!isCanonicalUuid(input.ticketId)) throw new Error('A conversation belongs to a ticket'); // a bug of the caller
    return new EmailConversation({ id: input.ticketId, version: 0, participants: [], senderAuthenticated: true, threads: [] });
  }

  /**
   * ADR-0095 §4: the conversation of the ticket a move opened for this one's case. The participants and whether the sender was authenticated go with the case, so
   * who may write by e-mail and who is in copy (ADR-0048 §4, §8) stay the same; the threads do not: they are the origin's mailbox's, and the first reply from the
   * destination's mailbox starts its own. This conversation does not change.
   */
  copyFor(ticketId: string): EmailConversation {
    if (!isCanonicalUuid(ticketId) || ticketId === this.state.id) throw new Error('A copied conversation belongs to another ticket'); // a bug of the caller
    return new EmailConversation({ id: ticketId, version: 0, participants: [...this.state.participants], senderAuthenticated: this.state.senderAuthenticated, threads: [] });
  }

  static fromSnapshot(snapshot: EmailConversationSnapshot): EmailConversation {
    return new EmailConversation({ ...snapshot, participants: [...snapshot.participants], threads: snapshot.threads.map((thread) => ({ ...thread })) });
  }

  get id(): string {
    return this.state.id;
  }

  get version(): number {
    return this.state.version;
  }

  get participants(): readonly string[] {
    return [...this.state.participants];
  }

  /**
   * Who a reply goes in copy to (ADR-0048 §8, ADR-0127 §1): the participants in the order they arrived, without the ticket's contact (`contactAddress`, compared
   * normalized), who is the reply's `To`.
   */
  copyRecipients(contactAddress: string): string[] {
    const contact = normalizedAddress(contactAddress);
    return this.state.participants.filter((address) => address !== contact);
  }

  /** Whether `address` (normalized) takes part. The ticket's contact is the caller's to check: it is the ticket's. */
  /** Addresses are compared normalized (trimmed, lower case), as contacts are (ADR-0032). */
  hasParticipant(address: string): boolean {
    return this.state.participants.includes(normalizedAddress(address));
  }

  /** The provider's conversation of the ticket in `mailboxId`, if mail of the ticket came through it. */
  threadIn(mailboxId: string): string | undefined {
    return this.state.threads.find((thread) => thread.mailboxId === mailboxId)?.threadId;
  }

  /** An accepted customer e-mail: its recipients take part from now on, and its thread is the latest of its mailbox. `true` when anything changed. */
  join(participants: readonly string[], thread: MailboxThread): boolean {
    const known = new Set(this.state.participants);
    const added = participants.map(normalizedAddress).filter((address) => address !== '' && !known.has(address) && known.add(address) !== undefined);
    const kept = [...this.state.participants, ...added].slice(0, MAX_PARTICIPANTS);
    const others = this.state.threads.filter((existing) => existing.mailboxId !== thread.mailboxId);
    const threads = [{ ...thread }, ...others];
    const changed = kept.length !== this.state.participants.length || this.state.threads[0]?.mailboxId !== thread.mailboxId || this.state.threads[0]?.threadId !== thread.threadId;
    this.state = { ...this.state, participants: kept, threads };
    return changed;
  }

  toSnapshot(): EmailConversationSnapshot {
    return { ...this.state, participants: [...this.state.participants], threads: this.state.threads.map((thread) => ({ ...thread })) };
  }
}
