import type { ErasurePlan } from '../domain/erasure-plan.js';
import { mentionFinder } from '../domain/mentions.js';
import type { KnownContact, PersonDirectory } from './ports/person-directory.js';
import type { Mention, PersonTicket, PersonTickets, TicketReference } from './ports/person-tickets.js';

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
  /** The tickets of somebody else: those they took part in, and those that somebody else opened from one of theirs, which may repeat what they wrote. */
  readonly inCopy: readonly TicketReference[];
  /** What others wrote in those that names the person, the newest first. `erased`: the officer chose it. */
  readonly mentions: ReadonlyArray<Mention & { readonly erased: boolean }>;
}

/** ADR-0191 §4: what a plan reaches, as it is now. The preview and the erasure ask it here, so that they cannot differ. */
export async function erasureScopeOf({ people, personTickets }: ErasureScopeDeps, { contactIds, addresses, kept, texts }: ErasurePlan, name: string | null): Promise<ErasureScope> {
  const [contacts, opened] = await Promise.all([people.byIds(contactIds), personTickets.openedBy(contactIds)]);
  const tickets = [...opened].sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  const theirs = [...new Set([...contacts.map(({ email }) => email), ...addresses])];
  const left = new Set(kept.map(({ ticketId }) => ticketId));
  const ids = tickets.map(({ id }) => id);
  const ofOthers = await Promise.all([personTickets.takenPartIn({ contactIds, addresses: theirs }, ids), personTickets.continuedByOthers(ids)]);
  const inCopy = [...new Map(ofOthers.flat().map((ticket) => [ticket.id, ticket])).values()];
  const find = mentionFinder([name, ...contacts.map(({ displayName }) => displayName), ...theirs]);
  const mentions = contactIds.length + addresses.length === 0 ? [] : await personTickets.mentionsIn(inCopy.map(({ id }) => id), contactIds, find);
  const chosen = new Set(texts);
  return { contacts, addresses: theirs, tickets, erased: tickets.filter(({ id }) => !left.has(id)), inCopy, mentions: mentions.map((mention) => ({ ...mention, erased: chosen.has(mention.textId) })) };
}
