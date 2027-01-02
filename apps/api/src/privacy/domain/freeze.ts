import { NOBODY_MARKED } from './erasure-plan.js';
import type { PersonMarks } from './erasure-plan.js';

/** An open ticket that goes on although the data are frozen, because the person accepted it (ADR-0191 §5; GDPR, art. 18.2), and who wrote it down. */
export interface AcceptedTicket {
  readonly ticketId: string;
  readonly at: Date;
  readonly by: string;
}

/** How many tickets were frozen, and how many went on, when it was done. */
export interface FreezeCounts {
  readonly tickets: number;
  readonly goingOn: number;
}

/** ADR-0191 §5: whose data are frozen and which open tickets go on. `addresses` is always empty: a ticket where they were only in copy belongs to somebody else. */
export interface Freeze extends PersonMarks {
  readonly accepted: readonly AcceptedTicket[];
  /** `null` until the data are frozen, and again when they are unfrozen while the request is open. Once it is closed, it stays. */
  readonly done: (FreezeCounts & { readonly at: Date; readonly by: string }) | null;
}

export const NOTHING_FROZEN: Freeze = Object.freeze({ contactIds: NOBODY_MARKED.contactIds, addresses: NOBODY_MARKED.addresses, accepted: [], done: null });
