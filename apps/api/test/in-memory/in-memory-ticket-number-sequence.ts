import type { TicketNumberSequence } from '../../src/ticketing/application/ports/ticket-number-sequence.js';

/** Same contract as the Mongo sequence: a counter per prefix, from 1, never rolled back. */
export class InMemoryTicketNumberSequence implements TicketNumberSequence {
  private readonly counters = new Map<string, number>();

  next(prefix: string): Promise<number> {
    const value = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, value);
    return Promise.resolve(value);
  }

  clear(): void {
    this.counters.clear();
  }
}
