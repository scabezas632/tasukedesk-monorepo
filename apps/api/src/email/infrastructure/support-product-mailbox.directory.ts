import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductMailboxDirectory } from '../../ticketing/application/ports/product-mailbox.directory.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';

/**
 * Ticketing's question of a move or a split to another product (ADR-0095 §2, §10): whether the product's own mailbox, the one its replies and notices leave from
 * (ADR-0048 §8), is connected and may send. A READ_ONLY mailbox never sends to a customer (decision of 2026-10-12), so it counts as none (decision of 2026-11-14).
 */
export class SupportProductMailboxDirectory implements ProductMailboxDirectory {
  constructor(private readonly mailboxes: SupportMailboxRepository) {}

  async hasConnectedMailbox(productId: string): Promise<boolean> {
    const id = canonicalUuid(productId);
    if (id === undefined) return false; // a value that is not an id never reaches the store, whose BSON conversion would throw on it
    const found = await this.mailboxes.findByProduct(id);
    return found.isSome() && found.unwrap().isConnected && !found.unwrap().isReadOnly;
  }

  async addressOf(mailboxId: string): Promise<string | null> {
    const id = canonicalUuid(mailboxId);
    if (id === undefined) return null;
    const found = await this.mailboxes.findById(id);
    return found.isSome() ? found.unwrap().address : null;
  }
}
