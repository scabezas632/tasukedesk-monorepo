import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ContactNotFoundError } from '../domain/contact.errors.js';
import { contactReadScopeOf } from './contact-read-scope.js';
import { withCompanyNames } from './contact-entries.js';
import type { ContactEntry } from './contact-entries.js';
import type { ContactReadPolicy } from './contact-read.policy.js';
import type { CompanyReader } from './ports/company.reader.js';
import type { ContactTicketPresenceReader } from './ports/contact-ticket-presence.reader.js';
import type { ContactReader } from './ports/contact.reader.js';
import type { HelpDeskDirectory } from './ports/help-desk.directory.js';

export interface GetContactQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly contactId: string;
}

/**
 * ADR-0057 `GetContact`: one contact, as `ListContacts` shows it, for an agent of a product that knows it. A contact no product of the agent knows answers
 * `CONTACT_NOT_FOUND`, the same as one that does not exist, so nobody learns which contacts other products have; an agent without memberships (the tenant admin's mark
 * included) gets it before anything is read. Whether a product knows the contact is read from the contact and, for the agent's products it does not name yet (the ticket
 * event may not have been handled), from the tickets. The id is the caller's text: any spelling finds the contact, and a value that is not an id is never read nor repeated.
 */
export class GetContact {
  constructor(
    private readonly reader: ContactReader,
    private readonly companies: CompanyReader,
    private readonly presence: ContactTicketPresenceReader,
    private readonly helpDesks: HelpDeskDirectory,
    private readonly policy: ContactReadPolicy,
  ) {}

  async execute(query: GetContactQuery): Promise<Result<ContactEntry, ContactNotFoundError>> {
    const id = canonicalUuid(query.contactId);
    if (id === undefined) return Err(new ContactNotFoundError('unknown'));
    const scope = await contactReadScopeOf(query.actor, this.policy, this.helpDesks);
    if (scope.productIds.length === 0) return Err(new ContactNotFoundError(id));
    const found = await this.reader.findById(id);
    if (found.isNone()) return Err(new ContactNotFoundError(id));
    const row = found.unwrap();

    const knownIn = new Set(row.knownInProductIds);
    for (const productId of scope.productIds) {
      if (!knownIn.has(productId) && (await this.presence.hasTicketIn(id, productId))) knownIn.add(productId);
    }
    const known = { ...row, knownInProductIds: [...knownIn] };
    if (!this.policy.canSee(scope, known)) return Err(new ContactNotFoundError(id));
    const [entry] = await withCompanyNames([this.policy.project(scope, known)], this.companies);
    return Ok(entry as ContactEntry);
  }
}
