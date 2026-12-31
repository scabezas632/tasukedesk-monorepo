import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { addressOf } from '../domain/erasure-plan.js';
import type { PersonalDataRequestRepository } from '../domain/personal-data-request.repository.js';
import { PersonalDataRequestClosedError } from '../domain/privacy.errors.js';
import type { PersonalDataNotAllowedError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import { loadRequest } from './load-request.js';
import type { KnownContact, PersonDirectory } from './ports/person-directory.js';
import type { PersonTickets } from './ports/person-tickets.js';
import type { PrivacyPolicy } from './privacy.policy.js';

const MAX_FOUND = 50;

export interface PersonSearchDeps {
  readonly requests: Pick<PersonalDataRequestRepository, 'findById'>;
  readonly policy: PrivacyPolicy;
  readonly people: PersonDirectory;
  readonly personTickets: PersonTickets;
}

export interface FoundPerson {
  readonly contacts: ReadonlyArray<KnownContact & { readonly tickets: number }>;
  /** The name finds more than these: another one, or the address, tells them apart. */
  readonly more: boolean;
  /** The address is, or was, in copy of tickets; `null` when no address was searched for, or it is in none. */
  readonly copy: { readonly address: string; readonly tickets: number } | null;
}

/**
 * ADR-0191 §1: whoever may be the person of a request, by exact address and by name. Without a text it is what they gave when they asked; the officer may try another name or
 * address, because a person may have several contacts and Tasuke Desk never merges them.
 */
export class FindPerson {
  constructor(private readonly deps: PersonSearchDeps) {}

  async execute(query: {
    readonly actor: ActorRef;
    readonly requestId: string;
    readonly text?: string | undefined;
  }): Promise<Result<FoundPerson, PersonalDataNotAllowedError | PersonalDataRequestNotFoundError | PersonalDataRequestClosedError>> {
    const { people, personTickets } = this.deps;
    const loaded = await loadRequest(this.deps, query);
    if (loaded.isErr()) return loaded;
    const { person } = loaded.unwrap().toSnapshot();
    if (person === null) return Err(new PersonalDataRequestClosedError());
    const typed = query.text?.trim() ?? '';
    const address = typed === '' ? person.email : addressOf(typed);
    const name = typed === '' ? person.name : address === undefined ? typed : null;

    const [byEmail, byName, copies] = await Promise.all([
      address === undefined ? [] : people.byEmail(address),
      name === null ? [] : people.byName(name, MAX_FOUND + 1),
      address === undefined ? [] : personTickets.takenPartIn({ contactIds: [], addresses: [address] }, []),
    ]);
    const all = [...new Map([...byEmail, ...byName].map((contact) => [contact.contactId, contact])).values()];
    const contacts = all.slice(0, MAX_FOUND);
    const tickets = await personTickets.countOf(contacts.map(({ contactId }) => contactId));
    return Ok({
      contacts: contacts.map((contact) => ({ ...contact, tickets: tickets.get(contact.contactId) ?? 0 })),
      more: all.length > MAX_FOUND,
      copy: address === undefined || copies.length === 0 ? null : { address, tickets: copies.length },
    });
  }
}
