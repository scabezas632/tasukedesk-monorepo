import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CorrectedField } from '../domain/correction.js';
import type { CorrectionStateRefusal } from '../domain/personal-data-request.js';
import { InvalidPersonalDataRequestError } from '../domain/privacy.errors.js';
import type { PersonalDataIdentityNotCheckedError, PersonalDataNotAllowedError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import { loadRequest } from './load-request.js';
import { changeRequest } from './personal-data-request-writing.js';
import type { PersonalDataRequestWritingDeps, RequestCommand, RequestRefusal } from './personal-data-request-writing.js';
import type { ContactCorrector, CorrectionRefusal, TicketCorrector } from './ports/correctors.js';
import type { KnownContact, PersonDirectory } from './ports/person-directory.js';
import type { PersonTickets } from './ports/person-tickets.js';

export interface CorrectingDeps extends PersonalDataRequestWritingDeps {
  readonly people: Pick<PersonDirectory, 'byIds'>;
  readonly personTickets: Pick<PersonTickets, 'countOf'>;
  readonly contactCorrector: ContactCorrector;
  readonly ticketCorrector: TicketCorrector;
}

export interface CorrectionPreview {
  /** What we have of each contact of the person. `products`: where it has to be corrected too, or the next time they come in it would be wrong again. */
  readonly contacts: ReadonlyArray<KnownContact & { readonly tickets: number; readonly products: readonly string[] }>;
}

/** ADR-0191 §5: what there is to correct of who was marked. It changes nothing. */
export class PreviewCorrection {
  constructor(private readonly deps: CorrectingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly requestId: string }): Promise<Result<CorrectionPreview, PersonalDataNotAllowedError | PersonalDataRequestNotFoundError | CorrectionStateRefusal>> {
    const loaded = await loadRequest(this.deps, query);
    if (loaded.isErr()) return loaded;
    const found = loaded.unwrap().correctionToRead();
    if (found.isErr()) return found;
    const { contactIds } = found.unwrap();
    const { contactCorrector, people, personTickets } = this.deps;
    const [contacts, tickets, products] = await Promise.all([people.byIds(contactIds), personTickets.countOf(contactIds), contactCorrector.comeFrom(contactIds)]);
    return Ok({ contacts: contacts.map((contact) => ({ ...contact, tickets: tickets.get(contact.contactId) ?? 0, products: products.get(contact.contactId) ?? [] })) });
  }
}

export interface CorrectPersonCommand extends RequestCommand {
  readonly contactId: string;
  /** What is left out stays as it was; one of both is needed. */
  readonly name?: string | undefined;
  readonly email?: string | undefined;
}

/**
 * ADR-0191 §5: corrects the name or the address of one contact of the person, and the copy that each of their tickets keeps, in one unit of work with the request. The tickets are
 * corrected also when the contact was right already: their copy is from the day they were opened.
 */
export class CorrectPerson {
  constructor(private readonly deps: CorrectingDeps) {}

  execute(command: CorrectPersonCommand): Promise<Result<void, RequestRefusal | CorrectionStateRefusal | PersonalDataIdentityNotCheckedError | CorrectionRefusal>> {
    const { contactCorrector, ticketCorrector } = this.deps;
    const { name: displayName, email } = command;
    return changeRequest(this.deps, command, async (request, ctx): Promise<Result<void, CorrectionStateRefusal | PersonalDataIdentityNotCheckedError | CorrectionRefusal>> => {
      const contactId = canonicalUuid(command.contactId) ?? command.contactId;
      const allowed = request.contactToCorrect(contactId);
      if (allowed.isErr()) return allowed;
      if (displayName === undefined && email === undefined) return Err(new InvalidPersonalDataRequestError('name'));
      const corrected = await contactCorrector.correct(contactId, { ...(displayName !== undefined && { displayName }), ...(email !== undefined && { email }) }, ctx);
      if (corrected.isErr()) return corrected;
      const contact = corrected.unwrap();
      const tickets = await ticketCorrector.correct(contactId, {
        ...(displayName !== undefined && { displayName: contact.displayName }),
        ...(email !== undefined && { email: { from: contact.previousEmail, to: contact.email } }),
      });
      const fields: readonly CorrectedField[] = [...(displayName === undefined ? [] : (['NAME'] as const)), ...(email === undefined ? [] : (['EMAIL'] as const))];
      if (contact.changed || tickets > 0) request.noteCorrection({ fields, tickets }, ctx);
      return Ok(undefined);
    });
  }
}
