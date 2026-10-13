import type { DisconnectMailbox } from '../../email/application/mailbox-connection.js';
import type { SupportMailboxRepository } from '../../email/domain/support-mailbox.repository.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ConnectedMailboxes } from '../application/ports/gmail-client.js';

/** `ConnectedMailboxes` through the email context: its repository to find the connected mailboxes, its `DisconnectMailbox` (as the administrator) to cut each one. */
export class OrganizationConnectedMailboxes implements ConnectedMailboxes {
  constructor(
    private readonly mailboxes: Pick<SupportMailboxRepository, 'list'>,
    private readonly disconnect: Pick<DisconnectMailbox, 'execute'>,
  ) {}

  async count(): Promise<number> {
    return (await this.mailboxes.list()).filter((mailbox) => mailbox.isConnected).length;
  }

  async disconnectAll(actor: ActorRef): Promise<{ readonly disconnected: number; readonly failed: number }> {
    let disconnected = 0;
    let failed = 0;
    for (const mailbox of (await this.mailboxes.list()).filter((item) => item.isConnected)) {
      // Each one on its own: a mailbox changed meanwhile (a concurrency refusal) is counted and the rest are still tried.
      if ((await this.disconnect.execute({ actor, mailboxId: mailbox.id })).isOk()) disconnected += 1;
      else failed += 1;
    }
    return { disconnected, failed };
  }
}
