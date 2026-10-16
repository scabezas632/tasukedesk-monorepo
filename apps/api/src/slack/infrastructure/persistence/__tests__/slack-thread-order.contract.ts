import { beforeEach, expect, it } from 'vitest';
import type { SlackThreadOrder } from '../../../application/ports/slack-threads.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const OTHER = '00000000-0000-7000-8000-0000000000c2';

/** The contract of `SlackThreadOrder` (D32), run against the in-memory twin and the Mongo store. `run` executes inside the organization. */
export function slackThreadOrderContract(make: () => Promise<SlackThreadOrder>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  let order: SlackThreadOrder;
  beforeEach(async () => {
    order = await make();
  });

  it('has settled nothing of a ticket it never heard of', () =>
    run(async () => {
      expect(await order.settledThrough(TICKET)).toBe(0);
    }));

  it('settles the numbers of a ticket up to the first one still missing, whatever order they were acknowledged in', () =>
    run(async () => {
      await order.acknowledge(TICKET, 2);
      expect(await order.settledThrough(TICKET)).toBe(0); // 1 has not reached the thread yet

      await order.acknowledge(TICKET, 4);
      await order.acknowledge(TICKET, 1);
      expect(await order.settledThrough(TICKET)).toBe(2);

      await order.acknowledge(TICKET, 3);
      expect(await order.settledThrough(TICKET)).toBe(4);
      expect(await order.settledThrough(OTHER)).toBe(0);
    }));

  it('takes the same number twice without complaint (a redelivered event)', () =>
    run(async () => {
      await order.acknowledge(TICKET, 1);
      await order.acknowledge(TICKET, 1);
      await order.acknowledge(TICKET, 2);

      expect(await order.settledThrough(TICKET)).toBe(2);
    }));

  it('stops waiting for the numbers up to the one given up, and goes on through those acknowledged after it', () =>
    run(async () => {
      await order.acknowledge(TICKET, 3);
      await order.acknowledge(TICKET, 5);

      await order.giveUpThrough(TICKET, 2);
      expect(await order.settledThrough(TICKET)).toBe(3);

      await order.giveUpThrough(TICKET, 1); // never back
      expect(await order.settledThrough(TICKET)).toBe(3);
      await order.acknowledge(TICKET, 1); // a number that arrives after it was given up changes nothing
      await order.acknowledge(TICKET, 4);
      expect(await order.settledThrough(TICKET)).toBe(5);
    }));

  it('gives up on a ticket it never heard of', () =>
    run(async () => {
      await order.giveUpThrough(TICKET, 3);
      expect(await order.settledThrough(TICKET)).toBe(3);
    }));
}
