import type { DomainEvent } from './domain-event.js';

/** Base of every aggregate: it records events and carries the version it was loaded with. */
export abstract class AggregateRoot<TId extends string> {
  private recorded: DomainEvent[] = [];

  protected constructor(
    readonly id: TId,
    /** Version read from storage; 0 means "never persisted". Repositories bump it on save. */
    readonly version: number,
  ) {}

  protected record(event: DomainEvent): void {
    this.recorded.push(event);
  }

  /** The recorded events, still recorded. A repository persists them and then calls `acknowledgeEvents`. */
  peekEvents(): readonly DomainEvent[] {
    return [...this.recorded];
  }

  /** Forgets events that were persisted; anything recorded since stays. A failed save never calls it. */
  acknowledgeEvents(persisted: readonly DomainEvent[]): void {
    const done = new Set(persisted);
    this.recorded = this.recorded.filter((event) => !done.has(event));
  }

  /**
   * Hands the recorded events over once, for in-memory adapters. A persistent repository prefers
   * `peekEvents` + `acknowledgeEvents` (through `AggregateWriter.saveAggregate`): events pulled before a
   * failed commit would otherwise be lost from the aggregate.
   */
  pullEvents(): DomainEvent[] {
    const events = this.recorded;
    this.recorded = [];
    return events;
  }
}
