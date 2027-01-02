/** One direct message of the bot about a ticket: ids only. */
export interface SentDirectMessage {
  readonly ticketId: string;
  readonly channelId: string;
  readonly ts: string;
}

/** Application port (ADR-0191 S10): the direct messages that carry data of a ticket, kept so that they can be deleted. */
export interface SlackDirectMessages {
  /** Writing the same message twice keeps one. */
  record(message: SentDirectMessage, sentAt: Date): Promise<void>;
  ofTickets(ticketIds: readonly string[]): Promise<readonly SentDirectMessage[]>;
  forget(message: SentDirectMessage): Promise<void>;
}
