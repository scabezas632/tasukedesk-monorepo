import type { MessageBodyFormat } from '../../../shared/kernel/message-body.js';
import type { TicketSource } from '../../domain/ticket-vocabulary.js';

/**
 * An image of the product's signature that a MARKDOWN reply shows inline (ADR-0087 §5, §7), already read: an image that could not be read is not here, and
 * the e-mail writes its label instead. PERSONAL DATA: the file name, which only reaches the e-mail.
 */
export interface OutboundInlineImage {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * A file the reply sends (ADR-0049): only the reply's own files, never one of a note (golden rule 2). Its name is what the customer sees on the e-mail; like the
 * body, it reaches the channel and nothing else (golden rule 7).
 */
export interface OutboundAttachment {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  /** Hex SHA-256 of the bytes, as the store measured them. */
  readonly sha256: string;
  /** Streams the bytes from the store; each call opens a new stream (a retried attempt reads them again). */
  open(): Promise<AsyncIterable<Uint8Array>>;
}

/**
 * One message of the conversation an e-mail reply carries under it when the agent asked for it (ADR-0141 §5): a PUBLIC message of the customer's side or a reply
 * that reached the customer, never a note (golden rule 2). PERSONAL DATA: the name, the text and the file names; they reach the channel and nothing else.
 */
export interface OutboundHistoryMessage {
  /** Who wrote it: the contact's name, or the sender name the customer saw on a reply; empty when unknown (a participant who is not the contact): the channel labels it. */
  readonly author: string;
  readonly at: Date;
  readonly body: string;
  /** How to read the body (`MARKDOWN` for a reply an agent wrote, `PLAIN` for what the customer wrote). */
  readonly bodyFormat: MessageBodyFormat;
  /** The names of its files, never the files themselves. */
  readonly attachmentNames: readonly string[];
}

/**
 * What an e-mail reply carries of its conversation (ADR-0048 §8), built from the PUBLIC messages of the ticket only (golden rule 2): never a note.
 */
export interface OutboundConversation {
  /**
   * Who the e-mail goes to in copy (ADR-0048 §4, ADR-0141 §3): the other participants of the ticket, its contact excepted, without the ones the reply removes
   * and with the ones it adds (at most 50). PERSONAL DATA.
   */
  readonly cc: readonly string[];
  /** The provider's conversation of the ticket in each mailbox it came through, the latest first: a reply from that mailbox goes there. */
  readonly threads: ReadonlyArray<{ readonly mailboxId: string; readonly threadId: string }>;
  /** The `Message-ID` of the last public message the customer saw (theirs, or a reply that left), for `In-Reply-To`; `null` when none has one. */
  readonly inReplyTo: string | null;
  /** The `Message-ID`s of the public messages, oldest first (the last 20), for `References`. */
  readonly references: readonly string[];
  /**
   * The last message of a customer, cut where its signature or its quoted history starts (ADR-0073 §3-4); `null` when nothing is left. Quoted under the reply
   * only when the product's `quoteMode` is `LAST_CUSTOMER_MESSAGE`: the channel, which reads the product's settings, leaves it out otherwise. PERSONAL DATA.
   */
  readonly quote: { readonly body: string; readonly at: Date } | null;
  /**
   * ADR-0141 §5: present only when the reply asks to include the conversation: the last 20 public messages other than the reply, newest first. The e-mail writes
   * them under the reply in place of the quote (then `quote` is `null`).
   */
  readonly history?: readonly OutboundHistoryMessage[];
}

/**
 * One reply handed to the customer channel. Only the PUBLIC message being delivered is ever here (golden rule 2): its body, its signature and its sender
 * name, never another message of the thread nor a note. The address is the ticket's contact, the one personal datum an e-mail cannot leave without, plus, on an e-mail ticket, the addresses in copy and, when the agent asked
 * for it, the public history of the conversation (`conversation`, ADR-0141): all of it reaches the channel and nothing else.
 */
export interface OutboundReply {
  /**
   * Stable across every attempt of this reply: the message id. A channel that cannot tell whether an earlier attempt left (a timeout, a lease that expired
   * while SENDING) finds it by this id before sending again (the e-mail adapter: the `Message-ID` it derives from it, ADR-0048 §9), so a reply is never sent twice.
   */
  readonly deliveryId: string;
  readonly ticketId: string;
  /** `IBU-1042`: the e-mail adapter puts it in the `Message-ID`, the `Reply-To` and the footer (ADR-0048 §8), never in the subject. */
  readonly ticketNumber: string;
  readonly productId: string;
  readonly source: TicketSource;
  /** What the customer called the ticket (ADR-0043), for the `Re:` subject; `null` when they gave none. */
  readonly customerSubject: string | null;
  readonly body: string;
  /**
   * How to read the body and the signature (ADR-0087 §1, assumption A7: a reply's signature is stored in the format of its body). A `MARKDOWN` reply leaves as
   * text and HTML (§7); a `PLAIN` one (stored before ADR-0087, or written in Slack) as text only, as before.
   */
  readonly bodyFormat: MessageBodyFormat;
  readonly signature: string | null;
  /** The images the signature of a `MARKDOWN` reply shows inline that could be read, in the order it shows them; empty for a `PLAIN` reply. */
  readonly signatureImages: readonly OutboundInlineImage[];
  readonly senderName: string;
  readonly to: { readonly displayName: string; readonly email: string };
  /** The files of the reply, in the order the agent gave them (ADR-0049); empty for most. */
  readonly attachments: readonly OutboundAttachment[];
  /**
   * Which send of the reply this is (ADR-0061 §3): 1 on the first, one more on every resend. Every attempt of one send shares it; a channel that tells
   * the sends apart (the e-mail `Message-ID`) uses it so that an earlier send never stands for this one.
   */
  readonly sendNumber: number;
  /** True when an earlier attempt of this send may have reached the channel: look it up by `deliveryId` and `sendNumber` before sending. */
  readonly previousAttemptUncertain: boolean;
  /** For a ticket that came by e-mail: its conversation (ADR-0048 §8). */
  readonly conversation?: OutboundConversation;
  /** ADR-0145 §8: the link to complete the missing fields, when the reply asks for them: the e-mail writes it under the body. It lets in who has it: never stored nor logged. */
  readonly fieldsLink?: string;
}

/** Why a channel refused a reply for good: the closed set of `ReplyFailed` (ADR-0048 §9). */
export type PermanentReplyFailure = 'RECIPIENT_REJECTED' | 'MESSAGE_REJECTED';

/**
 * What the channel did with a reply:
 * - `SENT`: it reached the channel (or an earlier uncertain attempt is found to have reached it); an e-mail channel says the `Message-ID` it left with.
 * - `TRANSIENT_FAILURE`: try again later (network, 5xx, 429, quota), at `retryAt` when the provider said so; it spends an attempt.
 * - `PERMANENT_FAILURE`: never (invalid recipient, rejected message).
 * - `UNAVAILABLE`: the channel cannot be used now (no mailbox configured, a mailbox disconnected): wait until `until` WITHOUT spending an attempt.
 */
export type ReplyDeliveryOutcome =
  | { readonly kind: 'SENT'; readonly emailMessageId?: string }
  | { readonly kind: 'TRANSIENT_FAILURE'; readonly retryAt?: Date }
  | { readonly kind: 'PERMANENT_FAILURE'; readonly reason: PermanentReplyFailure }
  | { readonly kind: 'UNAVAILABLE'; readonly until?: Date };

/**
 * The outbound customer port (ADR-0048 §8, golden rule 1): the only way a reply leaves for the customer. Only `DeliverReply`, the delivery half of
 * `ReplyToCustomer`, holds it (an architecture test checks the imports). Implemented by the e-mail adapter (SP-4); until a mailbox exists, by
 * `NotConfiguredReplyChannel`, which keeps replies waiting.
 */
export interface CustomerReplyChannel {
  deliver(reply: OutboundReply): Promise<ReplyDeliveryOutcome>;
}
