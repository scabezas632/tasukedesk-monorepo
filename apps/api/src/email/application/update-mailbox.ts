import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { InvalidMailboxDataError, MailboxAddressTakenError, MailboxAlreadyExistsError, MailboxNotFoundError } from '../domain/email.errors.js';
import type { MailboxMode } from '../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import { loadManagedMailbox } from './load-mailbox.js';

export interface UpdateMailboxCommand {
  readonly actor: ActorRef;
  readonly mailboxId: string;
  readonly aliases?: readonly string[];
  readonly plusAddressing?: boolean;
  readonly mode?: MailboxMode;
}

export type UpdateMailboxError = MailboxNotFoundError | InvalidMailboxDataError | MailboxAddressTakenError | MailboxAlreadyExistsError | ConcurrencyError;

/** Changes the aliases of a mailbox (each free in the installation) and whether its replies carry the subaddressed `Reply-To` (ADR-0048 §8). The address never changes. */
export class UpdateMailbox {
  constructor(
    private readonly mailboxes: SupportMailboxRepository,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: UpdateMailboxCommand): Promise<Result<void, UpdateMailboxError>> {
    const loaded = await loadManagedMailbox(this.mailboxes, command.actor, command.mailboxId);
    if (loaded.isErr()) return loaded;
    const mailbox = loaded.unwrap();
    const updated = mailbox.update({ ...(command.aliases === undefined ? {} : { aliases: command.aliases }), ...(command.plusAddressing === undefined ? {} : { plusAddressing: command.plusAddressing }), ...(command.mode === undefined ? {} : { mode: command.mode }) }, this.contexts.create({ actor: command.actor }));
    if (updated.isErr()) return updated;
    return this.mailboxes.save(mailbox);
  }
}
