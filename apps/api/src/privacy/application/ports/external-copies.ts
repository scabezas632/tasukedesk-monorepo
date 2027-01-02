import { EXTERNAL_DESTINATIONS } from '../../domain/external-erasure.js';
import type { ExternalCopy, ExternalDestination } from '../../domain/external-erasure.js';
import type { ExternalTrace } from '../../domain/external-removal.js';

/**
 * A copy as the integration knows it: `place` and `url` are where somebody finds it, `null` when it is not known. `trace` is all that `remove` will have: when it is asked, the
 * ticket is erased already, and its messages and addresses with it. `null` when the copy cannot be found any more.
 */
export type FoundCopy = Omit<ExternalCopy, 'id' | 'ticketNumber' | 'byHand'> & { readonly trace: ExternalTrace | null };

/**
 * Some messages of a ticket that stays: what the person wrote in a ticket of somebody else, and what the officer chose to erase of the others'. None when they were only in copy of it:
 * then only what carries the addresses of a mail says something of them.
 */
export interface TextsWanted {
  readonly ticketId: string;
  readonly messageIds: readonly string[];
}

/**
 * What came of trying to remove one copy. `REMOVED`: nothing that Tasuke Desk put there is left, also when it was gone already; `peopleWrote` says that what people wrote around it
 * stays. `LATER`: the service asked to wait, or there is more than one run does: it is asked again then, and it counts as no failure. What was removed is not found again; `position`
 * says how far it got over what stays, and comes back with the next call: without one, it starts over. `STOPPED`: only a person can go on; `NOT_KNOWN` when something is there and nobody can tell whether it has to go. What is thrown is a failure, and is tried again.
 */
export type CopyRemoval =
  | { readonly kind: 'REMOVED'; readonly peopleWrote: boolean }
  | { readonly kind: 'LATER'; readonly at: Date; readonly position?: ExternalTrace }
  | { readonly kind: 'STOPPED'; readonly reason: 'DISCONNECTED' | 'NOT_ALLOWED' | 'NOT_KNOWN' };

/** Implemented by each integration. */
export interface ExternalCopySource {
  readonly destination: ExternalDestination;
  /** Over what it keeps of its own copies: it asks nothing outside. */
  copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]>;
  /**
   * The same, of some messages and nothing else of their tickets: what goes with its `trace` is only what was copied of them. None when it is sure that there is no copy, and `trace`
   * is `null` when there may be one and nobody can tell which.
   */
  copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]>;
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
