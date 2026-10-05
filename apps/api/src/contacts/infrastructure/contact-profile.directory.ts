import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ContactProfileReader } from '../../identity/application/ports/contact-profile.reader.js';
import type { ContactRepository } from '../domain/contact.repository.js';

/**
 * What the contacts context offers identity (`GET /v1/me`), as the port of `identity` asks for it: the customer's own name, and nothing else (no e-mail, no company).
 * An id in any letter case is the same contact, and a value that is not an id never reaches the store, whose BSON UUIDs would throw on it.
 */
export class ContactProfileDirectory implements ContactProfileReader {
  constructor(private readonly contacts: ContactRepository) {}

  async displayNameOf(contactId: string): Promise<Option<string>> {
    const id = canonicalUuid(contactId);
    if (id === undefined) return None;
    const found = await this.contacts.findById(id);
    return found.isNone() ? None : Some(found.unwrap().toSnapshot().displayName);
  }
}
