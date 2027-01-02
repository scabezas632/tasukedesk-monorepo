import { EXTERNAL_DESTINATIONS } from '../../domain/external-erasure.js';
import type { ExternalCopy, ExternalDestination } from '../../domain/external-erasure.js';
import type { ExternalTrace } from '../../domain/external-removal.js';

/**
 * A copy as the integration knows it: `place` and `url` are where somebody finds it, `null` when it is not known. `trace` is all that `remove` will have: when it is asked, the
 * ticket is erased already, and its messages and addresses with it. `null` when the copy cannot be found any more.
 */
export type FoundCopy = Omit<ExternalCopy, 'id' | 'ticketNumber' | 'byHand'> & { readonly trace: ExternalTrace | null };

/**
 * What came of trying to remove one copy. `REMOVED`: nothing that Tasuke Desk put there is left, also when it was gone already; `peopleWrote` says that what people wrote around it
 * stays. `LATER`: the service asked to wait, or there is more than one run does: it is asked again then, and it counts as no failure. What was removed is not found again; `position`
 * says how far it got over what stays, and comes back with the next call: without one, it starts over. `STOPPED`: only a person can go on. What is thrown is a failure, and is tried
 * again.
 */
export type CopyRemoval =
  | { readonly kind: 'REMOVED'; readonly peopleWrote: boolean }
  | { readonly kind: 'LATER'; readonly at: Date; readonly position?: ExternalTrace }
  | { readonly kind: 'STOPPED'; readonly reason: 'DISCONNECTED' | 'NOT_ALLOWED' };

/** Implemented by each integration. */
export interface ExternalCopySource {
  readonly destination: ExternalDestination;
  /** Over what it keeps of its own copies: it asks nothing outside. */
  copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]>;
  /** Removes one, outside and in what it keeps of it, so that it is not found again. Doing it twice is the same as once. Nothing of a person goes to what it logs or throws. */
  remove(trace: ExternalTrace, how: { readonly deleteIssue: boolean; readonly position?: ExternalTrace | undefined }): Promise<CopyRemoval>;
}

/** The sources of every integration, registered at boot by their own modules: privacy imports none of them. */
export class ExternalCopySources {
  private readonly sources: ExternalCopySource[] = [];

  register(source: ExternalCopySource): void {
    if (this.sources.some(({ destination }) => destination === source.destination)) throw new Error(`The external copies of ${source.destination} are registered twice`);
    this.sources.push(source);
  }

  of(destination: ExternalDestination): ExternalCopySource {
    const found = this.sources.find((source) => source.destination === destination);
    if (found === undefined) throw new Error(`Nobody removes the external copies of ${destination}`);
    return found;
  }

  all(): readonly ExternalCopySource[] {
    return [...this.sources].sort((a, b) => EXTERNAL_DESTINATIONS.indexOf(a.destination) - EXTERNAL_DESTINATIONS.indexOf(b.destination));
  }
}
