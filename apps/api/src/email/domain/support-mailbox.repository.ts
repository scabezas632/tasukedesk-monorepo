import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { MailboxAddressTakenError, MailboxAlreadyExistsError } from './email.errors.js';
import type { SupportMailbox } from './support-mailbox.js';

/**
 * The support mailboxes of the organization (ADR-0048 §3). `save` also records the mailbox's addresses in the global directory in the same unit of work, so
 * an address is unique in the whole installation: one another mailbox (of any organization) holds is `MailboxAddressTakenError`, and nothing is written.
 * A product has at most one mailbox and an organization one default mailbox (`MailboxAlreadyExistsError`).
 */
export interface SupportMailboxRepository {
  findById(id: string): Promise<Option<SupportMailbox>>;
  findByProduct(productId: string): Promise<Option<SupportMailbox>>;
  findDefault(): Promise<Option<SupportMailbox>>;
  /** Every mailbox of the organization, oldest first: a handful (one per product and a default one). */
  list(): Promise<SupportMailbox[]>;
  save(mailbox: SupportMailbox): Promise<Result<void, ConcurrencyError | MailboxAddressTakenError | MailboxAlreadyExistsError>>;
}
