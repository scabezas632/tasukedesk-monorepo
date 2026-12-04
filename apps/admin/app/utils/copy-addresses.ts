import type { TicketParticipant } from '@tasuke/sdk';

/** The address shape the API accepts (the pattern of its schema); the server stays the authority, this only stops what is plainly not an address. */
const ADDRESS = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const MAX_ADDRESS_LENGTH = 254;

/**
 * ADR-0141 §3, §4: what the agent typed in the «Agregar» field: one address, or several separated by comma, trimmed, in lower case (as the API keeps them) and without repeats.
 * `invalid` is set when any piece is not an address; the caller then sends nothing.
 */
export function parseCopyAddresses(input: string): { addresses: string[]; invalid: boolean } {
  const addresses = [...new Set(input.split(',').map((piece) => piece.trim().toLowerCase()).filter((piece) => piece !== ''))];
  return { addresses, invalid: addresses.some((address) => address.length > MAX_ADDRESS_LENGTH || !ADDRESS.test(address)) };
}

/** The «Cc» edits of a reply in the making: the addresses it adds and the ones of the ticket's copy it takes out. */
export interface CopyDraft {
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

type Copies = readonly Pick<TicketParticipant, 'address'>[];
const inCopy = (base: Copies, address: string): boolean => base.some((copy) => copy.address.toLowerCase() === address);

/** Adds addresses to the draft: one already in the copy stays, one taken out here comes back (the removal is dropped), a new one is added once. */
export function addToCopyDraft(draft: CopyDraft, base: Copies, addresses: readonly string[]): CopyDraft {
  const add = [...draft.add];
  let remove = [...draft.remove];
  for (const address of addresses) {
    if (remove.includes(address)) remove = remove.filter((removed) => removed !== address);
    else if (!inCopy(base, address) && !add.includes(address)) add.push(address);
  }
  return { add, remove };
}

/** Takes an address out: one added here is simply forgotten, one of the ticket's copy becomes a removal. */
export function removeFromCopyDraft(draft: CopyDraft, base: Copies, address: string): CopyDraft {
  if (draft.add.includes(address)) return { add: draft.add.filter((added) => added !== address), remove: draft.remove };
  if (inCopy(base, address) && !draft.remove.includes(address)) return { add: draft.add, remove: [...draft.remove, address] };
  return draft;
}

/** The copy as the reply will leave it: the ticket's minus the removals, plus what the reply adds. */
export function effectiveCopies(base: readonly TicketParticipant[], draft: CopyDraft): TicketParticipant[] {
  return [...base.filter((copy) => !draft.remove.includes(copy.address.toLowerCase())), ...draft.add.map((address) => ({ address }))];
}

/** What travels with the reply: only what changed; `undefined` when nothing did. */
export function copyDraftRequest(draft: CopyDraft): { add?: string[]; remove?: string[] } | undefined {
  if (draft.add.length === 0 && draft.remove.length === 0) return undefined;
  return { ...(draft.add.length > 0 ? { add: [...draft.add] } : {}), ...(draft.remove.length > 0 ? { remove: [...draft.remove] } : {}) };
}
