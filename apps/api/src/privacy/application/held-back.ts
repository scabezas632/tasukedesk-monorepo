import type { PersonDirectory } from './ports/person-directory.js';
import type { PersonTickets } from './ports/person-tickets.js';
import type { PersonalDataRequestReader } from './ports/personal-data-request.reader.js';

export interface HeldBackDeps {
  readonly requests: Pick<PersonalDataRequestReader, 'open' | 'keptTickets'>;
  readonly people: Pick<PersonDirectory, 'byEmail' | 'byIds' | 'frozen'>;
  readonly personTickets: Pick<PersonTickets, 'openedBy' | 'takenPartIn'>;
}

export interface HeldBack {
  readonly tickets: readonly string[];
  readonly contacts: readonly string[];
}

const PAGE = 100;

/** Who is held back, and the tickets that are by themselves. */
interface Holding {
  readonly tickets: readonly string[];
  readonly contacts: readonly string[];
  readonly addresses: readonly string[];
}

/**
 * ADR-0191 §5, §6: what no period reaches. The tickets that an officer kept for a legal reason; everything of whoever has a request open, because what they asked to see cannot be gone
 * before somebody answers them; and everything of whoever has their data frozen, who asked us not to delete them. Who has a request is what the officer marked, and the address they gave
 * while nobody did.
 */
export function heldBack(deps: HeldBackDeps): Promise<HeldBack> {
  return heldBackNow(deps)();
}

/** The same, to ask again right before each thing that is deleted. Looking for the tickets of somebody walks the messages of the organization, so it is done again only when who is held back changed. */
export function heldBackNow(deps: HeldBackDeps): () => Promise<HeldBack> {
  let last: { readonly holding: string; readonly held: HeldBack } | undefined;
  return async () => {
    const now = await holdingOf(deps);
    const holding = JSON.stringify(now);
    if (last?.holding !== holding) last = { holding, held: await withTheirTickets(deps, now) };
    return last.held;
  };
}

async function holdingOf({ requests, people }: HeldBackDeps): Promise<Holding> {
  const tickets = new Set(await requests.keptTickets());
  const contacts = new Set<string>();
  const addresses = new Set<string>();
  for (let page = await requests.open({ limit: PAGE }); page.length > 0; page = page.length < PAGE ? [] : await requests.open({ limit: PAGE, after: page.at(-1)?.id })) {
    for (const { person, ticket, erasure, disclosure, freeze, correction } of page) {
      if (ticket !== null) tickets.add(ticket.id);
      if (person !== null) addresses.add(person.email);
      const marked = erasure ?? disclosure ?? freeze ?? correction;
      marked?.contactIds.forEach((contactId) => contacts.add(contactId));
      marked?.addresses.forEach((address) => addresses.add(address));
    }
  }
  for (let page = await people.frozen({ limit: PAGE }); page.length > 0; page = page.length < PAGE ? [] : await people.frozen({ limit: PAGE, after: page.at(-1) })) {
    for (const { contactId } of page) contacts.add(contactId);
  }
  return { tickets: [...tickets].sort(), contacts: [...contacts].sort(), addresses: [...addresses].sort() };
}

async function withTheirTickets({ people, personTickets }: HeldBackDeps, holding: Holding): Promise<HeldBack> {
  const [tickets, contacts, addresses] = [new Set(holding.tickets), new Set(holding.contacts), new Set(holding.addresses)];
  if (addresses.size + contacts.size === 0) return { tickets: [...tickets], contacts: [] };
  for (const { email } of await people.byIds([...contacts])) addresses.add(email);
  for (const address of addresses) for (const { contactId } of await people.byEmail(address)) contacts.add(contactId);
  const contactIds = [...contacts];
  const [opened, others] = await Promise.all([personTickets.openedBy(contactIds), personTickets.takenPartIn({ contactIds, addresses: [...addresses] }, [])]);
  for (const { id } of [...opened, ...others]) tickets.add(id);
  return { tickets: [...tickets], contacts: contactIds };
}
