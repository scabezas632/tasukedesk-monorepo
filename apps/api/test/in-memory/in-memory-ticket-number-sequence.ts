import type { TicketNumberSequence } from '../../src/ticketing/application/ports/ticket-number-sequence.js';
import { testTenants } from '../support/tenant.js';

/** Same contract as the Mongo sequence: a counter per prefix of a tenant (ADR-0030 §5), from 1, never rolled back. */
export class InMemoryTicketNumberSequence implements TicketNumberSequence {
  private readonly counters = new Map<string, number>();

  next(prefix: string): Promise<number> {
    const key = `${testTenants.current()}:${prefix}`;
    const value = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, value);
    return Promise.resolve(value);
  }

  clear(): void {
    this.counters.clear();
  }
}
