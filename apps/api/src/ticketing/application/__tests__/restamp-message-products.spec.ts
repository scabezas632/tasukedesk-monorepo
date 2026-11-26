import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { RESTAMP_EVERY_MS, RestampMessageProducts } from '../restamp-message-products.js';
import type { MessageProductStamper } from '../restamp-message-products.js';

const NOW = new Date('2026-11-26T10:00:00.000Z');

/** A stamper that answers a fixed count per run and counts its runs. */
class CountingStamper implements MessageProductStamper {
  runs = 0;
  constructor(private readonly counts: readonly number[]) {}
  stampMissing(): Promise<number> {
    const count = this.counts[this.runs] ?? 0;
    this.runs += 1;
    return Promise.resolve(count);
  }
}

const aRestamp = (stamper: MessageProductStamper) => {
  const clock = new FakeClock(NOW);
  const logger = new FakeAppLogger();
  return { clock, logger, restamp: new RestampMessageProducts({ stamper, clock, logger }) };
};

/** ADR-0104 §6: the messages a replica of the previous version wrote without a product after the backfill ran get it on a later run. */
describe('RestampMessageProducts', () => {
  it('stamps what is missing and runs again in an hour while its day has not passed', async () => {
    const stamper = new CountingStamper([3]);
    const { restamp, logger } = aRestamp(stamper);
    const outcome = await restamp.execute(new Date(NOW.getTime() + 2 * RESTAMP_EVERY_MS));
    expect(stamper.runs).toBe(1);
    expect(outcome).toEqual({ kind: 'RESCHEDULED', runAt: new Date(NOW.getTime() + RESTAMP_EVERY_MS) });
    expect(logger.infos).toEqual([{ event: 'message_products_restamped', fields: { count: 3 } }]);
  });

  it('logs nothing when nothing was left, and still runs again before its end', async () => {
    const { restamp, logger } = aRestamp(new CountingStamper([0]));
    const outcome = await restamp.execute(new Date(NOW.getTime() + 1));
    expect(outcome.kind).toBe('RESCHEDULED');
    expect(logger.lines()).toEqual([]);
  });

  it('ends once its last run is due, after stamping one more time', async () => {
    const stamper = new CountingStamper([1]);
    const { restamp } = aRestamp(stamper);
    expect(await restamp.execute(NOW)).toEqual({ kind: 'COMPLETED' });
    expect(stamper.runs).toBe(1);
  });
});
