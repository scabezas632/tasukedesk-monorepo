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

  /** Hands the recorded events over once. Repositories call it before opening the transaction. */
  pullEvents(): DomainEvent[] {
    const events = this.recorded;
    this.recorded = [];
    return events;
  }
}
