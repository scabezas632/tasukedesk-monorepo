import { describe, expect, it } from 'vitest';
import { Rendezvous } from './rendezvous.js';

describe('Rendezvous (makes two writers pass a check before either writes, so a race is certain instead of hoped for)', () => {
  it('holds every caller until all the parties arrived, then releases them together', async () => {
    const meeting = new Rendezvous(2, 1000);
    const order: string[] = [];
    const first = meeting.wait().then(() => order.push('first'));
    await Promise.resolve();
    expect(order).toEqual([]); // alone, it is still held
    const second = meeting.wait().then(() => order.push('second'));
    await Promise.all([first, second]);
    expect(order.sort()).toEqual(['first', 'second']);
  });

  it('fails the party that waits alone after the timeout instead of hanging the whole test run', async () => {
    const meeting = new Rendezvous(2, 20); // the other party failed before it ever arrived
    await expect(meeting.wait()).rejects.toThrow(/did not arrive/);
  });

  it('does not fail a party that was released in time, even after the timeout would have elapsed', async () => {
    const meeting = new Rendezvous(2, 50);
    const both = Promise.all([meeting.wait(), meeting.wait()]);
    await expect(both).resolves.toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
});
