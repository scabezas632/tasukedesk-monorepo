import type { ProductMailboxDirectory } from '../../application/ports/product-mailbox.directory.js';

/**
 * The mailboxes a move asks about (ADR-0095 §2, `DESTINATION_HAS_NO_MAILBOX`): the e-mail context plugs its own in when its module starts, so ticketing never
 * imports it. Until then (an installation without it, a test) it fails CLOSED: no product has a connected mailbox, so an e-mail ticket never moves to a product
 * whose notice and replies could not leave.
 */
export class SwitchableProductMailboxDirectory implements ProductMailboxDirectory {
  private current: ProductMailboxDirectory | undefined;

  use(directory: ProductMailboxDirectory): void {
    this.current = directory;
  }

  hasConnectedMailbox(productId: string): Promise<boolean> {
    return this.current === undefined ? Promise.resolve(false) : this.current.hasConnectedMailbox(productId);
  }

  addressOf(mailboxId: string): Promise<string | null> {
    return this.current === undefined ? Promise.resolve(null) : this.current.addressOf(mailboxId);
  }
}
