import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ParticipantLimitReachedError } from './ticketing.errors.js';

/** Addresses are compared normalized (trimmed, lower case), as contacts are (ADR-0032). */
export const normalizedAddress = (address: string): string => address.trim().toLowerCase();

/**
 * ADR-0141 §3, §6: a change of the copy as it applies, its addresses normalized and without the ones it both adds and removes: those cancel out, and the copy stays as it
 * was for them (no phantom change in the activity, nothing new awaiting its first reply). Shared by the change an agent makes and the copy a reply leaves with.
 */
export function netCopyChange(change: { readonly add: readonly string[]; readonly remove: readonly string[] }): { readonly add: string[]; readonly remove: string[] } {
  const add = change.add.map(normalizedAddress).filter((address) => address !== '');
  const remove = change.remove.map(normalizedAddress).filter((address) => address !== '');
  const both = new Set(add.filter((address) => remove.includes(address)));
  return { add: add.filter((address) => !both.has(address)), remove: remove.filter((address) => !both.has(address)) };
}

/** At most this many addresses take part in the conversation of one ticket: an e-mail with more recipients keeps the first ones; an agent that would pass it is refused (ADR-0141 §6). */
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
  /**
   * PERSONAL DATA (ADR-0141 §5, stored under `pii`): the participants an AGENT added that no delivered reply has been sent to yet, in the order they were added. It is
   * what tells the composer to offer «Incluir la conversación». A snapshot stored before this field reads as empty.
   */
  readonly awaitingFirstReply: readonly string[];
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
    const conversation = new EmailConversation({ id: input.ticketId, version: 0, participants: [], awaitingFirstReply: [], senderAuthenticated: input.senderAuthenticated, threads: [] });
    conversation.join(input.participants, input.thread);
    return conversation;
  }

  /**
   * The conversation of a ticket imported from another help desk (ADR-0078 §6): nobody in copy and no thread in any mailbox yet, so the first reply starts one
   * in the product's mailbox. Its sender counts as authenticated: the import is the operator's, never an e-mail Tasuke received.
   */
  static imported(input: { readonly ticketId: string }): EmailConversation {
    if (!isCanonicalUuid(input.ticketId)) throw new Error('A conversation belongs to a ticket'); // a bug of the caller
    return new EmailConversation({ id: input.ticketId, version: 0, participants: [], awaitingFirstReply: [], senderAuthenticated: true, threads: [] });
  }

  /**
   * ADR-0095 §4: the conversation of the ticket a move opened for this one's case. The participants and whether the sender was authenticated go with the case, so
   * who may write by e-mail and who is in copy (ADR-0048 §4, §8) stay the same, and so do the agent-added ones that still await a reply (ADR-0141 §5); the threads do not: they are the origin's mailbox's, and the first reply from the
   * destination's mailbox starts its own. This conversation does not change.
   */
  copyFor(ticketId: string): EmailConversation {
    if (!isCanonicalUuid(ticketId) || ticketId === this.state.id) throw new Error('A copied conversation belongs to another ticket'); // a bug of the caller
    return new EmailConversation({ id: ticketId, version: 0, participants: [...this.state.participants], awaitingFirstReply: [...this.state.awaitingFirstReply], senderAuthenticated: this.state.senderAuthenticated, threads: [] });
  }

  static fromSnapshot(snapshot: EmailConversationSnapshot): EmailConversation {
    // ADR-0141 §5: a document stored before `awaitingFirstReply` does not have it, and reads as empty.
    const awaiting = (snapshot.awaitingFirstReply as readonly string[] | undefined) ?? [];
    return new EmailConversation({ ...snapshot, participants: [...snapshot.participants], awaitingFirstReply: [...awaiting], threads: snapshot.threads.map((thread) => ({ ...thread })) });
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

  /** ADR-0141 §5: the participants an agent added that no delivered reply has gone to yet (normalized, in the order they were added). */
  get awaitingFirstReply(): readonly string[] {
    return [...this.state.awaitingFirstReply];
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

  /**
   * ADR-0141 §1, §6: an agent adds addresses to the copy and removes any of them, the customer's or an agent's. Addresses are normalized; the removals apply first,
   * adding one that is there, removing one that is not and both for the same address change nothing (`netCopyChange`). What an agent adds awaits its first reply (§5); what it removes stops awaiting. A change that
   * would leave more than `MAX_PARTICIPANTS` is refused whole (`ParticipantLimitReachedError`) and changes nothing: unlike a customer's e-mail (`join`), it never cuts
   * in silence. The ticket's contact and the support mailboxes are the caller's to refuse: they are not this aggregate's to know. `added` and `removed` are the addresses
   * that really changed, which the activity counts.
   */
  changeByAgent(change: { readonly add: readonly string[]; readonly remove: readonly string[] }): Result<{ readonly added: string[]; readonly removed: string[] }, ParticipantLimitReachedError> {
    const net = netCopyChange(change);
    const toRemove = new Set(net.remove);
    const removed = this.state.participants.filter((address) => toRemove.has(address));
    const kept = this.state.participants.filter((address) => !toRemove.has(address));
    const known = new Set(kept);
    const added = net.add.filter((address) => !known.has(address) && known.add(address) !== undefined);
    if (kept.length + added.length > MAX_PARTICIPANTS) return Err(new ParticipantLimitReachedError(MAX_PARTICIPANTS));
    const awaiting = [...this.state.awaitingFirstReply.filter((address) => !toRemove.has(address)), ...added];
    this.state = { ...this.state, participants: [...kept, ...added], awaitingFirstReply: awaiting };
    return Ok({ added, removed });
  }

  /**
   * ADR-0141 §5: a reply was delivered to `recipients` (its «To» and its copy): they no longer await their first reply. `true` when the list changed. The delivery of a
   * reply calls it, in the unit of work that applies the delivery.
   */
  markReplyDelivered(recipients: readonly string[]): boolean {
    const delivered = new Set(recipients.map(normalizedAddress));
    const awaiting = this.state.awaitingFirstReply.filter((address) => !delivered.has(address));
    if (awaiting.length === this.state.awaitingFirstReply.length) return false;
    this.state = { ...this.state, awaitingFirstReply: awaiting };
    return true;
  }

  toSnapshot(): EmailConversationSnapshot {
    return { ...this.state, participants: [...this.state.participants], awaitingFirstReply: [...this.state.awaitingFirstReply], threads: this.state.threads.map((thread) => ({ ...thread })) };
  }
}
