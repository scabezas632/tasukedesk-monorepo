import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Contact, ExternalIdentity } from './contact.js';
import type { ContactAlreadyExistsError } from './contact.errors.js';

export interface ContactRepository {
  findById(id: string): Promise<Option<Contact>>;
  /** The contact with the address, however it is typed (`normalizeEmail`); `None` for a value that is not an address. */
  findByEmail(email: string): Promise<Option<Contact>>;
  /** The contact that holds the external identity: BOTH the product and the external user id must belong to the same identity. */
  findByIdentity(identity: ExternalIdentity): Promise<Option<Contact>>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ContactAlreadyExistsError)` when another contact has the address or an
   * identity: the unique indexes decide, so two concurrent writers cannot both succeed. Inside a larger unit of work the
   * duplicate aborts that transaction (MongoDB does not let it continue), so the caller re-reads in a NEW one (`ResolveContact`).
   */
  save(contact: Contact): Promise<Result<void, ConcurrencyError | ContactAlreadyExistsError>>;
}
