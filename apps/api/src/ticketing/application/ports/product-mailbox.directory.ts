/**
 * Asked of the e-mail context by a move or a split to another product (ADR-0095 §2, §10, `DESTINATION_HAS_NO_MAILBOX`): whether the product has a connected
 * support mailbox (ADR-0048 §8) that may send (not READ_ONLY, decision of 2026-11-14), the one its replies and notices leave from. An e-mail ticket only moves to a product that has one: otherwise neither the notice of the move nor any reply could
 * leave. Ticketing never imports the e-mail context. False for an unknown product and for a value that is not an id.
 */
export interface ProductMailboxDirectory {
  hasConnectedMailbox(productId: string): Promise<boolean>;
  /** ADR-0191 §7: the address of a mailbox by its id, so that somebody can find there the mail of a ticket; `null` when it does not exist any more. */
  addressOf(mailboxId: string): Promise<string | null>;
}
