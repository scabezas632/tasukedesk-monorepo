import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ImportMailboxDirectory } from '../../ticketing/application/ports/import-mailbox.directory.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';

/** Ticketing's question about the mailbox an import maps a product to (ADR-0078 §3), answered from the support mailboxes of the organization in progress. */
export class SupportMailboxImportDirectory implements ImportMailboxDirectory {
  constructor(private readonly mailboxes: SupportMailboxRepository) {}

  async isConnectedMailboxOf(productId: string, address: string): Promise<boolean> {
    const id = canonicalUuid(productId);
    if (id === undefined) return false;
    const found = await this.mailboxes.findByProduct(id); // a product has at most one mailbox: the one its replies leave from (ADR-0048 §8)
    if (found.isNone()) return false;
    const mailbox = found.unwrap();
    return mailbox.isConnected && mailbox.addresses().includes(address.trim().toLowerCase());
  }
}
