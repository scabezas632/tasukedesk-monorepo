/** What happened to a dependency (ADR-0110 §3): the internal request opened it, the dependent ticket resolved it or reopened it. */
export type TicketDependencyTransitionKind = 'OPENED' | 'RESOLVED' | 'REOPENED';

/** One event of a dependency: its kind, when it happened and the dependency's version after it (the event's `aggregateVersion`), which orders them. */
export interface TicketDependencyTransition {
  readonly kind: TicketDependencyTransitionKind;
  readonly at: Date;
  readonly version: number;
}

/** The ids every dependency event carries, fixed when the request is opened. Ids only (golden rule 7). */
export interface TicketDependencyFactIds {
  readonly dependencyId: string;
  readonly originTicketId: string;
  readonly originProductId: string;
  readonly dependentTicketId: string;
  readonly dependentProductId: string;
}

/** One row of `ticket_dependency_facts`: a dependency and every transition that arrived, in version order. */
export interface TicketDependencyFact extends TicketDependencyFactIds {
  readonly transitions: readonly TicketDependencyTransition[];
}

/**
 * ADR-0110 §6: the dependency projection of `analytics`, one row per dependency, in the tenant of the context (ADR-0030). Fed by the dependency events, which
 * arrive at least once and in any order: a transition is kept once per version, and the open intervals are read from them in version order, so a redelivery or a
 * reordering converges on the same row. Writes join the ambient transaction (the inbox's of the projection handler).
 */
export interface TicketDependencyFactStore {
  record(ids: TicketDependencyFactIds, transition: TicketDependencyTransition): Promise<void>;
  /**
   * The dependencies of tickets of the origin product that may have been open in `[from, to)`: first opened before `to`, and not resolved for good before `from`
   * (still open, or last resolved at `from` or later). The computation clips their intervals to the period. A product that is not an id answers nothing.
   */
  listWaitingBetween(originProductId: string, from: Date, to: Date): Promise<readonly TicketDependencyFact[]>;
  /**
   * The dependencies on tickets of the dependent product first opened in `[from, to)`: the internal requests it received (ADR-0192). At most `limit`: a caller that
   * must know whether there are more asks for one beyond its cap. A product that is not an id answers nothing.
   */
  listReceivedBetween(dependentProductId: string, from: Date, to: Date, limit: number): Promise<readonly TicketDependencyFact[]>;
  /** For each of these tickets of the origin product that has a dependency, resolved or not, when the first of them was opened (ADR-0164). A ticket without one is absent. */
  firstOpenedAtOf(originProductId: string, originTicketIds: readonly string[]): Promise<ReadonlyMap<string, Date>>;
  /**
   * The ones of these tickets of the origin product that have a dependency on the dependent product, whenever it was opened and resolved or not (ADR-0165).
   * A product that is not an id answers nothing.
   */
  requestedTo(originProductId: string, originTicketIds: readonly string[], dependentProductId: string): Promise<ReadonlySet<string>>;
}
