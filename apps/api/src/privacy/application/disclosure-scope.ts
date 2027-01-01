import { NOBODY_MARKED } from '../domain/erasure-plan.js';
import type { PersonMarks } from '../domain/erasure-plan.js';
import { erasureScopeOf } from './erasure-scope.js';
import type { ErasureScope, ErasureScopeDeps } from './erasure-scope.js';
import type { PersonDataSources } from './ports/person-data.js';
import type { PersonTicket, TicketReference } from './ports/person-tickets.js';

export interface DisclosureScopeDeps extends ErasureScopeDeps {
  readonly sources: PersonDataSources;
}

export interface DisclosureScope extends Pick<ErasureScope, 'contacts' | 'addresses' | 'mentions'> {
  /** The ones the person opened, the newest first. `internal`: how many internal texts each has, those of the requests born from it included. */
  readonly tickets: ReadonlyArray<PersonTicket & { readonly internal: number }>;
  /** By ticket of those, the internal requests born from it, which the person knows nothing of. */
  readonly requests: ReadonlyMap<string, readonly string[]>;
  /** The ones of somebody else where the person wrote. One they were only in copy of is not told: nothing in it is theirs. */
  readonly takenPart: readonly TicketReference[];
  /** How many texts about the person the file leaves out: those, and what others wrote in the tickets of others that names them. */
  readonly withheld: number;
}

/** ADR-0191 §3: what is kept of a person, as it is now. What the officer reads and what the file says ask it here, so that they cannot differ. */
export async function disclosureScopeOf(deps: DisclosureScopeDeps, { contactIds, addresses }: PersonMarks, name: string | null): Promise<DisclosureScope> {
  const { personTickets, sources } = deps;
  const [scope, own, takenPart] = await Promise.all([erasureScopeOf(deps, { ...NOBODY_MARKED, contactIds, addresses }, name), personTickets.ownedBy(contactIds), personTickets.wroteIn(contactIds)]);
  const requests = await personTickets.requestsFrom(own.map(({ id }) => id));
  const counts = await Promise.all(sources.internalTexts().map((source) => source.countOf([...own.map(({ id }) => id), ...[...requests.values()].flat()])));
  const internalOf = (ticketId: string): number => [ticketId, ...(requests.get(ticketId) ?? [])].reduce((total, id) => counts.reduce((sum, count) => sum + (count.get(id) ?? 0), total), 0);
  const tickets = own.map((ticket) => ({ ...ticket, internal: internalOf(ticket.id) }));
  return { contacts: scope.contacts, addresses: scope.addresses, mentions: scope.mentions, tickets, requests, takenPart, withheld: tickets.reduce((total, { internal }) => total + internal, scope.mentions.length) };
}
