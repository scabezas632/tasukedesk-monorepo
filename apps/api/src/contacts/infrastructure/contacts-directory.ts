import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ContactAddressBounce, ContactDirectory, RequesterClaims, ResolveRequesterError } from '../../ticketing/application/ports/contact.directory.js';
import { InvalidTicketDataError, RequesterConflictError } from '../../ticketing/domain/ticketing.errors.js';
import type { TicketContactSnapshot } from '../../ticketing/domain/ticket.js';
import type { ResolveContact } from '../application/resolve-contact.js';
import { ContactAlreadyExistsError, InvalidContactDataError } from '../domain/contact.errors.js';
import type { ContactRepository } from '../domain/contact.repository.js';

/**
 * What the contacts context offers ticketing (ADR-0032), as the port of `ticketing` asks for it. An API caller names an address
 * and, when it has one, a name: that is steps 2 to 4 of the chain, so it finds or creates the contact and never updates it (only
 * the claims of a signed token do). Its errors are translated, so that ticketing never sees the contacts domain: an address a
 * contact cannot be made of is invalid ticket data, and a resolution that kept losing a race (a duplicate, a stale write) is a
 * conflict the caller may retry. Nothing personal travels in either.
 */
export class ContactsDirectory implements ContactDirectory {
  constructor(
    private readonly resolveContact: ResolveContact,
    private readonly contacts: ContactRepository,
  ) {}

  async resolve(command: { readonly actor: ActorRef; readonly requester: RequesterClaims; readonly senderAuthenticated?: boolean; readonly correlationId?: string | undefined }): Promise<Result<{ contactId: string }, ResolveRequesterError>> {
    const resolved = await this.resolveContact.execute({
      actor: command.actor,
      email: command.requester.email,
      ...(command.requester.displayName === undefined ? {} : { displayName: command.requester.displayName }),
      ...(command.senderAuthenticated === true ? { senderAuthenticated: true } : {}),
      ...(command.correlationId === undefined ? {} : { correlationId: command.correlationId }),
    });
    if (resolved.isOk()) return Ok({ contactId: resolved.unwrap().contactId });
    const error = resolved.unwrapErr();
    if (error instanceof InvalidContactDataError) return Err(new InvalidTicketDataError('contact'));
    // "Conflict" tells the caller to retry, so only a lost race is one (a duplicate that persisted, a stale write). Anything else is a
    // bug: it surfaces as a fault that names it, never passed off as something a retry may fix.
    if (error instanceof ContactAlreadyExistsError || error instanceof ConcurrencyError) return Err(new RequesterConflictError());
    const unmapped: never = error; // `error` is `never` here only while every error of ResolveContact is mapped above: a new one stops compiling
    throw new Error(`The contacts directory does not map ${(unmapped as DomainError).name}`, { cause: unmapped });
  }

  async snapshotOf(contactId: string): Promise<Option<TicketContactSnapshot>> {
    const id = canonicalUuid(contactId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    const found = await this.contacts.findById(id);
    if (found.isNone()) return None;
    const { displayName, email, companyId } = found.unwrap().toSnapshot();
    return Some({ displayName, email, companyId, ...(found.unwrap().frozen ? { frozen: true } : {}) });
  }

  /** ADR-0061 §8: the date and the code of the flag, never the address it flagged (that stays in this context, under `pii`). */
  async addressBounceOf(contactId: string): Promise<Option<ContactAddressBounce>> {
    const id = canonicalUuid(contactId);
    if (id === undefined) return None;
    const flag = (await this.contacts.findById(id)).map((contact) => contact.bouncedAddress).unwrapOr(null);
    return flag === null ? None : Some({ bouncedAt: new Date(flag.at), code: flag.code });
  }
}
