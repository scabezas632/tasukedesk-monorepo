import { beforeEach, describe, expect, it } from 'vitest';
import type { TicketNumberSequence } from '../../../application/ports/ticket-number-sequence.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';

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

    // Thirty requests at once on a fresh prefix, the first ones racing to create its counter: every one succeeds and nobody is handed the same number twice.
    // `allSettled` waits for all of them, so a failure is reported here instead of leaving increments in flight for the next test.
    it('never hands out the same number twice under concurrency, the first request of a prefix included', async () => {
      const settled = await Promise.allSettled(Array.from({ length: 30 }, () => world.sequence.next('IBU')));
      expect(settled.filter((outcome) => outcome.status === 'rejected')).toEqual([]);
      const numbers = settled.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value] : []));
      expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    });

    // ADR-0030 §5: a prefix and a number are unique per tenant, and TRI-n is per tenant too, so each tenant counts its own prefixes from 1.
    it('counts each tenant apart: the same prefix, TRI included, is an independent counter in every tenant', async () => {
      expect([await world.sequence.next('IBU'), await world.sequence.next('IBU'), await world.sequence.next('TRI')]).toEqual([1, 2, 1]);
      expect([await inTenant(OTHER_TENANT_ID, () => world.sequence.next('IBU')), await inTenant(OTHER_TENANT_ID, () => world.sequence.next('TRI'))]).toEqual([1, 1]);
      expect(await world.sequence.next('IBU')).toBe(3);
    });
  });
}

export { describe };
