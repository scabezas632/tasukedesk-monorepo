import { beforeEach, describe, expect, it } from 'vitest';
import type { TicketNumberSequence } from '../../../application/ports/ticket-number-sequence.js';

export interface TicketNumberSequenceWorld {
  readonly sequence: TicketNumberSequence;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo sequence must pass (ADR-0018: a counter per prefix that is never rolled back). */
export function ticketNumberSequenceContract(make: () => Promise<TicketNumberSequenceWorld>): void {
  let world: TicketNumberSequenceWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('TicketNumberSequence contract', () => {
    it('starts every prefix at 1 and counts up', async () => {
      expect([await world.sequence.next('IBU'), await world.sequence.next('IBU'), await world.sequence.next('IBU')]).toEqual([1, 2, 3]);
    });

    it('counts each prefix apart, TRI included: they are independent counters', async () => {
      expect(await world.sequence.next('IBU')).toBe(1);
      expect(await world.sequence.next('TRI')).toBe(1);
      expect(await world.sequence.next('IBU')).toBe(2);
      expect(await world.sequence.next('ABC')).toBe(1);
      expect(await world.sequence.next('TRI')).toBe(2);
    });

    // Two requests that both ask first on a fresh prefix, and thirty at once afterwards: nobody is handed the same number twice.
    it('never hands out the same number twice under concurrency, the first request of a prefix included', async () => {
      const numbers = await Promise.all(Array.from({ length: 30 }, () => world.sequence.next('IBU')));
      expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    });
  });
}

export { describe };
