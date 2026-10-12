import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { MailboxAdministrationNotAllowedError } from '../domain/email.errors.js';
import type { DisconnectReason, MailboxMode, MailboxStatus } from '../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import type { MailboxCursorStore } from './ports/mailbox-cursor.store.js';
import { seesMailbox } from './mailbox-administration.policy.js';

/** A mailbox as its administrators read it: configuration and the state of the connection, never the token. */
export interface MailboxView {
  readonly id: string;
  readonly address: string;
  readonly aliases: readonly string[];
  readonly productId: string | null;
  readonly isDefault: boolean;
  readonly plusAddressing: boolean;
  readonly mode: MailboxMode;
  readonly status: MailboxStatus;
  readonly connectedAt: Date | null;
  readonly disconnectedAt: Date | null;
  readonly disconnectReason: DisconnectReason | null;
  /** When its poller last read it through; `null` before the first read. */
  readonly lastSyncAt: Date | null;
}

/**
 * The mailboxes the actor manages, oldest first: all of them for the organization's administrator, those of its products for a `PRODUCT_ADMIN`. Anybody who
 * manages no mailbox at all (not an administrator of anything) is refused.
 */
export class ListMailboxes {
  constructor(
    private readonly mailboxes: SupportMailboxRepository,
    private readonly cursors: Pick<MailboxCursorStore, 'lastSyncOf'>,
  ) {}

  async execute(command: { readonly actor: ActorRef }): Promise<Result<MailboxView[], MailboxAdministrationNotAllowedError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || (!actor.tenantAdmin && !actor.memberships.some((membership) => membership.role === 'PRODUCT_ADMIN'))) return Err(new MailboxAdministrationNotAllowedError());
    const visible = (await this.mailboxes.list()).filter((mailbox) => seesMailbox(actor, mailbox.productId));
    const synced = await this.cursors.lastSyncOf(visible.map((mailbox) => mailbox.id));
    return Ok(
      visible.map((mailbox) => {
        const s = mailbox.toSnapshot();
        return { id: s.id, address: s.address, aliases: s.aliases, productId: s.productId, isDefault: s.productId === null, plusAddressing: s.plusAddressing, mode: s.mode, status: s.status, connectedAt: s.connectedAt, disconnectedAt: s.disconnectedAt, disconnectReason: s.disconnectReason, lastSyncAt: synced.get(s.id) ?? null };
      }),
    );
  }
}
