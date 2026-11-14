/**
 * Asked of the e-mail context by a move (ADR-0095 §2, `DESTINATION_HAS_NO_MAILBOX`): whether the product has a connected support mailbox (ADR-0048 §8), the
 * one its replies and notices leave from. An e-mail ticket only moves to a product that has one: otherwise neither the notice of the move nor any reply could
 * leave. Ticketing never imports the e-mail context. False for an unknown product and for a value that is not an id.
 */
export interface ProductMailboxDirectory {
  hasConnectedMailbox(productId: string): Promise<boolean>;
}
