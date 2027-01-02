/** One message of a ticket, as far as its e-mail goes. */
export interface TicketMailMessage {
  readonly id: string;
  /** The RFC `Message-ID` it came or left with; `null` when it has none. */
  readonly mailId: string | null;
  /** A reply to the customer: what was sent for it is kept by its id. */
  readonly reply: boolean;
  /** It has no `Message-ID` of its own and still came or went by mail: sent by another help desk, or a copy of a message that did. */
  readonly mailUnknown: boolean;
}

/** What ticketing keeps of the mail of one ticket: ids only. */
export interface MailsOfTicket {
  readonly ticketId: string;
  readonly productId: string | null;
  /** The provider's conversation of each mailbox: the latest one only. */
  readonly threads: ReadonlyArray<{ readonly mailboxId: string; readonly threadId: string }>;
  /** The newest first. */
  readonly messages: readonly TicketMailMessage[];
  /** The automatic notices of the ticket: what was sent for each is kept by its id. */
  readonly noticeIds: readonly string[];
}

/** What the e-mail context reads of ticketing to remove the mail of a ticket (ADR-0191 §7). */
export interface TicketMails {
  of(ticketIds: readonly string[]): Promise<readonly MailsOfTicket[]>;
  /** Which of these threads of a mailbox are the conversation of a ticket other than `ticketId`. */
  threadsOfOtherTickets(mailboxId: string, threadIds: readonly string[], ticketId: string): Promise<readonly string[]>;
  /** Which of these `Message-ID`s are of a message of a ticket other than `ticketId`. An erased message has none any more. */
  mailsOfOtherTickets(mailIds: readonly string[], ticketId: string): Promise<readonly string[]>;
}
