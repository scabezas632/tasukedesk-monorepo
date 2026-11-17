import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Contact, ExternalIdentity, GroupIdentity } from './contact.js';
import type { ContactAlreadyExistsError } from './contact.errors.js';

export interface ContactRepository {
  findById(id: string): Promise<Option<Contact>>;
  /** The contact with the address, however it is typed (`normalizeEmail`); `None` for a value that is not an address. */
  findByEmail(email: string): Promise<Option<Contact>>;
  /** The contact that holds the external identity: BOTH the product and the external user id must belong to the same identity. */
  findByIdentity(identity: ExternalIdentity): Promise<Option<Contact>>;
  /** ADR-0116 §3: the contact that holds the identity at a product group: BOTH the group and the external user id must belong to the same identity. */
  findByGroupIdentity(identity: GroupIdentity): Promise<Option<Contact>>;
  /**
   * ADR-0092 §1: one page of the ids of the contacts whose address has EXACTLY `domain` (normalized as a company domain; not a suffix) and that have no
   * company, ascending by id, after `afterId` when given. Empty for a value that is not a domain. Served by the index on the domain of the address.
   */
  idsWithoutCompanyByDomain(domain: string, page: ContactIdPage): Promise<string[]>;
  /** ADR-0092 §3: how many contacts `idsWithoutCompanyByDomain` would walk, through the same index. 0 for a value that is not a domain. */
  countWithoutCompanyByDomain(domain: string): Promise<number>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(ContactAlreadyExistsError)` when another contact has the address or an
   * identity: the unique indexes decide, so two concurrent writers cannot both succeed. Inside a larger unit of work the
   * duplicate aborts that transaction (MongoDB does not let it continue), so the caller re-reads in a NEW one (`ResolveContact`).
   */
  save(contact: Contact): Promise<Result<void, ConcurrencyError | ContactAlreadyExistsError>>;
}

/** A keyset page of contact ids: the ones after `afterId` (an id of a previous page), at most `limit`. */
export interface ContactIdPage {
  readonly afterId?: string;
  readonly limit: number;
}
