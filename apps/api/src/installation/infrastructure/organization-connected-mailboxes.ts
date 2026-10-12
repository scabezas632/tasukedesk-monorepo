import type { DisconnectMailbox } from '../../email/application/mailbox-connection.js';
import type { SupportMailboxRepository } from '../../email/domain/support-mailbox.repository.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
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

  async disconnectAll(actor: ActorRef): Promise<Result<number, DomainError>> {
    let disconnected = 0;
    for (const mailbox of (await this.mailboxes.list()).filter((item) => item.isConnected)) {
      const result = await this.disconnect.execute({ actor, mailboxId: mailbox.id });
      if (result.isErr()) return result;
      disconnected += 1;
    }
    return Ok(disconnected);
  }
}
