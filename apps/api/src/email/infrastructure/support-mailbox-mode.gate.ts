import type { MailboxModeGate } from '../../ticketing/application/ports/mailbox-mode.gate.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';

/** Ticketing's question about the mailbox modes (decision of 2026-10-12), answered from the support mailboxes of the organization in progress. */
export class SupportMailboxModeGate implements MailboxModeGate {
  constructor(private readonly mailboxes: SupportMailboxRepository) {}

  async anyReadOnly(query: { readonly productId: string | null; readonly mailboxIds: readonly string[] }): Promise<boolean> {
    const found = await Promise.all([
      ...(query.productId === null ? [] : [this.mailboxes.findByProduct(query.productId)]),
      ...[...new Set(query.mailboxIds)].map((id) => this.mailboxes.findById(id)),
    ]);
    return found.some((mailbox) => mailbox.isSome() && mailbox.unwrap().isReadOnly);
  }
}
