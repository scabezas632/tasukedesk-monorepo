/** Where a ticket is copied outside Tasuke Desk (ADR-0191 §7). */
export const EXTERNAL_DESTINATIONS = ['SLACK', 'LINEAR', 'GMAIL'] as const;
export type ExternalDestination = (typeof EXTERNAL_DESTINATIONS)[number];

/** One copy, as somebody finds it there. */
export interface ExternalCopy {
  /** The same as what removes it (`ExternalRemoval`), when Tasuke Desk does. */
  readonly id: string;
  readonly ticketId: string;
  readonly ticketNumber: string;
  /** The channel, the issue or the mailbox; `null` when Tasuke Desk does not know it any more. */
  readonly place: string | null;
  readonly url: string | null;
  /**
   * Why it was for a person from the start. `SOMEBODY_ELSES`: the ticket is of somebody else, and only what the person wrote in it has to go. `NOT_KNOWN`: what it takes to find it
   * was never kept. `null` when Tasuke Desk removes it.
   */
  readonly byHand: 'SOMEBODY_ELSES' | 'NOT_KNOWN' | null;
}

/** What happens with an issue of Linear: it is left empty for the team that works in it, or it is deleted with all it has. */
export type IssueEnding = 'EMPTY' | 'DELETE';

export interface ExternalCopies {
  readonly destination: ExternalDestination;
  readonly copies: readonly ExternalCopy[];
}

/** What is copied in one destination and when it was settled. `doneBy` is who said that they erased it there, and `null` when Tasuke Desk removed it all. */
export interface ExternalErasure extends ExternalCopies {
  readonly count: number;
  /** Empty once the request closes: which tickets were of one person is not kept. */
  readonly copies: readonly ExternalCopy[];
  readonly doneAt: Date | null;
  readonly doneBy: string | null;
}

/** One that Tasuke Desk removes is always itself: what removes it has its id. The ones for a person are the same when they read the same. */
const keyOf = ({ id, ticketId, place, url, byHand }: ExternalCopy): string => (byHand === null ? id : JSON.stringify([ticketId, place, url, byHand]));

/** What was known and what is found now, only where there is something. A destination with one more copy is pending again. */
export function externalWith(known: readonly ExternalErasure[], found: readonly ExternalCopies[]): readonly ExternalErasure[] {
  return EXTERNAL_DESTINATIONS.flatMap((destination) => {
    const before = known.find((erasure) => erasure.destination === destination);
    const copies = new Map((before?.copies ?? []).map((copy) => [keyOf(copy), copy]));
    for (const copy of found.filter((one) => one.destination === destination).flatMap((one) => one.copies)) copies.set(keyOf(copy), copy);
    if (before !== undefined && copies.size === before.copies.length) return [before];
    return copies.size === 0 ? [] : [{ destination, count: copies.size, copies: [...copies.values()], doneAt: null, doneBy: null }];
  });
}
