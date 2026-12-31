import { EXTERNAL_DESTINATIONS } from '../../domain/external-erasure.js';
import type { ExternalCopy, ExternalDestination } from '../../domain/external-erasure.js';

/** A copy as the integration knows it: `place` and `url` are where somebody finds it, `null` when it is not known. */
export type FoundCopy = Omit<ExternalCopy, 'ticketNumber'>;

/** Implemented by each integration, over what it keeps of its own copies. It asks nothing outside. */
export interface ExternalCopySource {
  readonly destination: ExternalDestination;
  copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]>;
}

/** The sources of every integration, registered at boot by their own modules: privacy imports none of them. */
export class ExternalCopySources {
  private readonly sources: ExternalCopySource[] = [];

  register(source: ExternalCopySource): void {
    if (this.sources.some(({ destination }) => destination === source.destination)) throw new Error(`The external copies of ${source.destination} are registered twice`);
    this.sources.push(source);
  }

  all(): readonly ExternalCopySource[] {
    return [...this.sources].sort((a, b) => EXTERNAL_DESTINATIONS.indexOf(a.destination) - EXTERNAL_DESTINATIONS.indexOf(b.destination));
  }
}
