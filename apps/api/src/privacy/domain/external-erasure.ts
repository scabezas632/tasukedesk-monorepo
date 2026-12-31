/** Where a ticket is copied outside Tasuke Desk (ADR-0191 §7). */
export const EXTERNAL_DESTINATIONS = ['SLACK', 'LINEAR', 'GMAIL'] as const;
export type ExternalDestination = (typeof EXTERNAL_DESTINATIONS)[number];

/** One copy, as somebody finds it there. */
export interface ExternalCopy {
  readonly ticketId: string;
  readonly ticketNumber: string;
  /** The channel, the issue or the mailbox; `null` when Tasuke Desk does not know it any more. */
  readonly place: string | null;
  readonly url: string | null;
}

export interface ExternalCopies {
  readonly destination: ExternalDestination;
  readonly copies: readonly ExternalCopy[];
}

/** What somebody has to erase by hand in one destination, and who said that they did. */
export interface ExternalErasure extends ExternalCopies {
  readonly count: number;
  /** Empty once the request closes: which tickets were of one person is not kept. */
  readonly copies: readonly ExternalCopy[];
  readonly doneAt: Date | null;
  readonly doneBy: string | null;
}

const keyOf = ({ ticketId, place, url }: ExternalCopy): string => JSON.stringify([ticketId, place, url]);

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
