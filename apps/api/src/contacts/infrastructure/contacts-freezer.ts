import type { ContactFreezer } from '../../privacy/application/ports/freezers.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { Contact } from '../domain/contact.js';
import type { ContactRepository } from '../domain/contact.repository.js';

/** Implements the privacy port `ContactFreezer` (ADR-0191 §5) through the aggregate, whose events are the proof of it. */
export class ContactsFreezer implements ContactFreezer {
  constructor(private readonly contacts: Pick<ContactRepository, 'findById' | 'save'>) {}

  async freezeContacts(contactIds: readonly string[], ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    for (const contactId of contactIds) {
      const changed = await this.change(contactId, (contact) => contact.freeze(ctx));
      if (changed.isErr()) return changed;
    }
    return Ok(undefined);
  }

  unfreezeContact(contactId: string, ctx: DomainContext): Promise<Result<boolean, ConcurrencyError>> {
    return this.change(contactId, (contact) => contact.unfreeze(ctx));
  }

  private async change(contactId: string, decide: (contact: Contact) => { readonly changed: boolean }): Promise<Result<boolean, ConcurrencyError>> {
    const found = await this.contacts.findById(contactId);
    if (found.isNone()) return Ok(false);
    const contact = found.unwrap();
    if (!decide(contact).changed) return Ok(false);
    const saved = await this.contacts.save(contact);
    return saved.isErr() ? Err(new ConcurrencyError('Contact', contactId)) : Ok(true); // neither its address nor its identities change: whatever it was, somebody else wrote it
  }
}
