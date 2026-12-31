import type { ErasurePlan } from '../domain/erasure-plan.js';
import type { KnownContact, PersonDirectory } from './ports/person-directory.js';
import type { PersonTicket, PersonTickets, TicketReference } from './ports/person-tickets.js';

export interface ErasureScopeDeps {
  readonly people: PersonDirectory;
  readonly personTickets: PersonTickets;
}

export interface ErasureScope {
  readonly contacts: readonly KnownContact[];
  /** Every address of theirs: those of the contacts and those that are only in copy. */
  readonly addresses: readonly string[];
  /** Their tickets and the copies of them, the newest first. */
  readonly tickets: readonly PersonTicket[];
  /** Those of `tickets` that nobody left out. */
  readonly erased: readonly PersonTicket[];
  /** The tickets of somebody else they took part in. */
  readonly inCopy: readonly TicketReference[];
}

/** ADR-0191 §4: what a plan reaches, as it is now. The preview and the erasure ask it here, so that they cannot differ. */
export async function erasureScopeOf({ people, personTickets }: ErasureScopeDeps, { contactIds, addresses, kept }: ErasurePlan): Promise<ErasureScope> {
  const [contacts, opened] = await Promise.all([people.byIds(contactIds), personTickets.openedBy(contactIds)]);
  const tickets = [...opened].sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  const theirs = [...new Set([...contacts.map(({ email }) => email), ...addresses])];
  const left = new Set(kept.map(({ ticketId }) => ticketId));
  const inCopy = await personTickets.takenPartIn({ contactIds, addresses: theirs }, tickets.map(({ id }) => id));
  return { contacts, addresses: theirs, tickets, erased: tickets.filter(({ id }) => !left.has(id)), inCopy };
}
