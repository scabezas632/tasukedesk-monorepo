import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidPersonalDataRequestError } from './privacy.errors.js';

/** Why a ticket stays although the person asked to erase it (ADR-0191 §4; GDPR, art. 17.3): the law orders to keep it, or it is needed for a claim. */
export const KEEP_REASONS = ['LEGAL_DUTY', 'LEGAL_CLAIMS'] as const;
export type KeepReason = (typeof KEEP_REASONS)[number];

export interface KeptTicket {
  readonly ticketId: string;
  readonly reason: KeepReason;
  readonly at: Date;
  readonly by: string;
}

export interface PersonMarks {
  /** The contacts that are the person. They are never merged. */
  readonly contactIds: readonly string[];
  /** The addresses of theirs that are no contact: they were only in copy. */
  readonly addresses: readonly string[];
}

/** ADR-0191 §1, §4: who the person is among what we keep, and what is left out of the erasure, ticket by ticket. */
export interface ErasurePlan extends PersonMarks {
  readonly kept: readonly KeptTicket[];
  /** The messages of somebody else, in a ticket of somebody else, that name the person and are erased too: the officer chose each one. */
  readonly texts: readonly string[];
}

export const NOBODY_MARKED: ErasurePlan = Object.freeze({ contactIds: [], addresses: [], kept: [], texts: [] });
/** Of each kind. */
export const MAX_MARKS = 50;
const MAX_ADDRESS = 254;
const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+$/;

/** An address as it is kept, or `undefined` when it is not one. */
export function addressOf(text: string): string | undefined {
  const address = text.trim().normalize('NFC').toLowerCase();
  return address.length <= MAX_ADDRESS && ADDRESS.test(address) ? address : undefined;
}

const inOrder = (values: readonly string[]): string[] => [...new Set(values)].sort();

export function marksOf({ contactIds, addresses }: PersonMarks): Result<PersonMarks, InvalidPersonalDataRequestError> {
  const contacts = inOrder(contactIds);
  if (contacts.length > MAX_MARKS) return Err(new InvalidPersonalDataRequestError('contactIds'));
  const known = addresses.map(addressOf);
  const valid = known.filter((address) => address !== undefined);
  if (valid.length < known.length || new Set(valid).size > MAX_MARKS) return Err(new InvalidPersonalDataRequestError('copyAddresses'));
  return Ok({ contactIds: contacts, addresses: inOrder(valid) });
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, i) => value === b[i]);
export const sameMarks = (a: PersonMarks, b: PersonMarks): boolean => same(a.contactIds, b.contactIds) && same(a.addresses, b.addresses);
/** Whether a contact or an address of `before` is not the person any more. */
export const leavesOut = (before: PersonMarks, after: PersonMarks): boolean => before.contactIds.some((id) => !after.contactIds.includes(id)) || before.addresses.some((address) => !after.addresses.includes(address));
