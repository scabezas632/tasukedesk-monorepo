import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidMailboxDataError } from '../domain/email.errors.js';
import type { MailboxAddressTakenError, MailboxAdministrationNotAllowedError, MailboxAlreadyExistsError } from '../domain/email.errors.js';
import { SupportMailbox } from '../domain/support-mailbox.js';
import type { MailboxMode } from '../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import { canManageMailbox } from './mailbox-administration.policy.js';
import type { MailboxProductDirectory } from './ports/mailbox-connection.js';

export interface RegisterMailboxCommand {
  readonly actor: ActorRef;
  readonly address: string;
  readonly aliases?: readonly string[];
  /** `null`: the organization's default mailbox, whose mail goes to triage (P8). */
  readonly productId: string | null;
  readonly plusAddressing?: boolean;
  readonly mode?: MailboxMode;
}

export type RegisterMailboxError = MailboxAdministrationNotAllowedError | InvalidMailboxDataError | MailboxAlreadyExistsError | MailboxAddressTakenError | ConcurrencyError;

/**
 * Registers a support mailbox (ADR-0048 §3): the mailbox of a product (its `PRODUCT_ADMIN` or the organization's administrator) or the default mailbox of the
 * organization (its administrator). It is not connected yet: that is the mailbox's own consent (`StartMailboxConnection`). A product of another organization,
 * or none at all, is invalid data; the address must be free in the whole installation.
 */
export class RegisterMailbox {
  constructor(
    private readonly mailboxes: SupportMailboxRepository,
    private readonly products: MailboxProductDirectory,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RegisterMailboxCommand): Promise<Result<{ readonly mailboxId: string }, RegisterMailboxError>> {
    const productId = command.productId === null ? null : canonicalUuid(command.productId);
    if (productId === undefined) return Err(new InvalidMailboxDataError('productId'));
    const allowed = canManageMailbox(command.actor, productId);
    if (allowed.isErr()) return allowed;
    if (productId !== null && !(await this.products.exists(productId))) return Err(new InvalidMailboxDataError('productId'));
    const ctx = this.contexts.create({ actor: command.actor });
    const registered = SupportMailbox.register({ address: command.address, aliases: command.aliases ?? [], productId, ...(command.plusAddressing === undefined ? {} : { plusAddressing: command.plusAddressing }), ...(command.mode === undefined ? {} : { mode: command.mode }) }, ctx);
    if (registered.isErr()) return registered;
    const mailbox = registered.unwrap();
    const saved = await this.mailboxes.save(mailbox);
    return saved.isErr() ? saved : Ok({ mailboxId: mailbox.id });
  }
}
