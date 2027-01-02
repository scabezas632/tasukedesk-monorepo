import type { ExternalCopy, ExternalErasure } from '../domain/external-erasure.js';
import type { ExternalRemoval, RemovalStop } from '../domain/external-removal.js';

/** One copy as the officer reads it. `reason` is why it is for a person; `null` when they said that it is still there. */
export interface ExternalCopyView extends Omit<ExternalCopy, 'id' | 'byHand'> {
  readonly state: 'PENDING' | 'REMOVED' | 'BY_HAND';
  readonly reason: RemovalStop | 'SOMEBODY_ELSES' | null;
}

const stateOf = ({ byHand }: ExternalCopy, settled: boolean, removal: ExternalRemoval | undefined): Pick<ExternalCopyView, 'state' | 'reason'> => {
  if (settled) return { state: 'REMOVED', reason: null };
  if (byHand !== null || removal === undefined) return { state: 'BY_HAND', reason: byHand };
  return removal.state === 'STOPPED' ? { state: 'BY_HAND', reason: removal.reason } : { state: removal.state, reason: null };
};

/** How far each copy of a destination got (ADR-0191 §7). `removals`: by the id of the copy, while the destination is not settled. */
export const copiesViewOf = ({ copies, doneAt }: ExternalErasure, removals: ReadonlyMap<string, ExternalRemoval>): readonly ExternalCopyView[] =>
  copies.map((copy) => ({ ticketId: copy.ticketId, ticketNumber: copy.ticketNumber, place: copy.place, url: copy.url, ...stateOf(copy, doneAt !== null, removals.get(copy.id)) }));
