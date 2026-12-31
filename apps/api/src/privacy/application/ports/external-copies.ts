/** Where a ticket is copied outside Tasuke Desk (ADR-0191 §7). */
export const EXTERNAL_DESTINATIONS = ['SLACK', 'LINEAR', 'GMAIL'] as const;
export type ExternalDestination = (typeof EXTERNAL_DESTINATIONS)[number];

export interface ExternalCopy {
  readonly ticketId: string;
}

/** Implemented by each integration, over what it keeps of its own copies. It asks nothing outside. */
export interface ExternalCopySource {
  readonly destination: ExternalDestination;
  copiesOf(ticketIds: readonly string[]): Promise<readonly ExternalCopy[]>;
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
