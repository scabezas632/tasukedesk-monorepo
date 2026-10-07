import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Contact } from '../domain/contact.js';
import { ContactNotFoundError } from '../domain/contact.errors.js';
import type { ContactRepository } from '../domain/contact.repository.js';

/** Like `loadCompany`: any spelling of a valid id finds the contact; a value that is not an id never reaches the store. */
export async function loadContact(contacts: ContactRepository, contactId: string): Promise<Result<Contact, ContactNotFoundError>> {
  const id = canonicalUuid(contactId);
  const found = id === undefined ? undefined : await contacts.findById(id);
  return found?.isSome() === true ? Ok(found.unwrap()) : Err(new ContactNotFoundError(id ?? 'unknown'));
}
