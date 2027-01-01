import { NOBODY_MARKED } from '../domain/erasure-plan.js';
import type { PersonMarks } from '../domain/erasure-plan.js';
import { erasureScopeOf } from './erasure-scope.js';
import type { ErasureScope, ErasureScopeDeps } from './erasure-scope.js';
import type { PersonDataSources } from './ports/person-data.js';
import type { PersonTicket } from './ports/person-tickets.js';

export interface DisclosureScopeDeps extends ErasureScopeDeps {
  readonly sources: PersonDataSources;
}

export interface DisclosureScope extends Pick<ErasureScope, 'contacts' | 'addresses' | 'inCopy' | 'mentions'> {
  /** The ones the person opened, the newest first. `internal`: how many internal texts each has, those of the requests born from it included. */
  readonly tickets: ReadonlyArray<PersonTicket & { readonly internal: number }>;
  /** How many texts about the person the file leaves out: those, and what others wrote in the tickets of others that names them. */
  readonly withheld: number;
}

/** ADR-0191 §3: what is kept of a person, as it is now. What the officer reads and what the file says ask it here, so that they cannot differ. */
export async function disclosureScopeOf(deps: DisclosureScopeDeps, { contactIds, addresses }: PersonMarks, name: string | null): Promise<DisclosureScope> {
  const [scope, own] = await Promise.all([erasureScopeOf(deps, { ...NOBODY_MARKED, contactIds, addresses }, name), deps.personTickets.ownedBy(contactIds)]);
  const counts = await Promise.all(deps.sources.internalTexts().map((source) => source.countOf(own.map(({ id }) => id))));
  const tickets = own.map((ticket) => ({ ...ticket, internal: counts.reduce((total, count) => total + (count.get(ticket.id) ?? 0), 0) }));
  return { contacts: scope.contacts, addresses: scope.addresses, inCopy: scope.inCopy, mentions: scope.mentions, tickets, withheld: tickets.reduce((total, { internal }) => total + internal, scope.mentions.length) };
}
