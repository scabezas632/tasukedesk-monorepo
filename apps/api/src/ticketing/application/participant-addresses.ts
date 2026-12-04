import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { normalizedAddress } from '../domain/email-conversation.js';
import { InvalidParticipantAddressError, ParticipantIsContactError, ParticipantIsSupportMailboxError } from '../domain/ticketing.errors.js';
import type { SupportAddressDirectory } from './ports/system-notice.log.js';

/** A change of the copy of a ticket as an agent asks for it (ADR-0141 §8): what to add and what to remove, as typed. Personal data. */
export interface ParticipantChangeInput {
  readonly add?: readonly string[] | undefined;
  readonly remove?: readonly string[] | undefined;
}

/** The same change, normalized (trimmed, lower case) and checked, without repeats. */
export interface CheckedParticipantChange {
  readonly add: string[];
  readonly remove: string[];
}

export type ParticipantAddressError = InvalidParticipantAddressError | ParticipantIsContactError | ParticipantIsSupportMailboxError;

/** One `local@domain` without spaces or the characters that make a list or a header out of it; the transport layer already checked it as an e-mail (zod). */
const SHAPE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+$/;
const MAX_ADDRESS_LENGTH = 254;

/** `jane+tag@x` is `jane@x`: the support mailboxes are kept without their subaddresses (ADR-0048 §3). */
const withoutSubaddress = (address: string): string => {
  const at = address.lastIndexOf('@');
  const local = address.slice(0, at);
  const plus = local.indexOf('+');
  return plus <= 0 ? address : `${local.slice(0, plus)}${address.slice(at)}`;
};

const distinct = (addresses: readonly string[]): string[] => [...new Set(addresses)];

/** Whether `address` is one of the organization's support mailboxes, with or without a subaddress (ADR-0048 §3): it is never put in a ticket's copy. */
export function isSupportMailbox(supportAddresses: SupportAddressDirectory, address: string): Promise<boolean> {
  return supportAddresses.isMailboxAddress(withoutSubaddress(normalizedAddress(address)));
}

/**
 * ADR-0141 §6: the addresses an agent adds to and removes from the copy of a ticket. Each one is a valid address, normalized; the ticket's contact (`contactEmail`) is
 * its «Para», so it is neither added nor removed; a support mailbox of the organization is not added (the reply would come back in as a new message). Removing a
 * support mailbox is allowed: it cannot be there, so it changes nothing. The first address that breaks a rule fails the whole change. No error carries an address
 * (golden rule 7). Shared by `ChangeTicketParticipants` and `ReplyToCustomer`, so that the two apply the same rules.
 */
export async function checkParticipantChange(supportAddresses: SupportAddressDirectory, contactEmail: string, input: ParticipantChangeInput): Promise<Result<CheckedParticipantChange, ParticipantAddressError>> {
  const contact = normalizedAddress(contactEmail);
  const checked = { add: [] as string[], remove: [] as string[] };
  for (const [list, addresses] of [['add', input.add ?? []], ['remove', input.remove ?? []]] as const) {
    for (const typed of addresses) {
      const address = normalizedAddress(typed);
      if (address.length > MAX_ADDRESS_LENGTH || !SHAPE.test(address)) return Err(new InvalidParticipantAddressError());
      if (address === contact) return Err(new ParticipantIsContactError());
      if (list === 'add' && (await isSupportMailbox(supportAddresses, address))) return Err(new ParticipantIsSupportMailboxError());
      checked[list].push(address);
    }
  }
  return Ok({ add: distinct(checked.add), remove: distinct(checked.remove) });
}
