import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { ManualTimeLimit } from '../../../../../test/fakes/manual-time-limit.js';
import { EachLocationReader } from '../read-each-location.js';

describe('EachLocationReader: the locations of a gauge read on their own (SP-14)', () => {
  // An abandoned read is not cancelled: issuing another one on every scrape would pile them up on the pool of a location that never answers.
  it('never issues a new read to a location whose abandoned read has not settled, and reads it again once it has', async () => {
    const time = new ManualTimeLimit();
    const logger = new FakeAppLogger();
    const reader = new EachLocationReader<string>('test', logger, time.limit);
    const issued: string[] = [];
    let settleStuck: (value: number) => void = () => undefined;
    const read = (location: string): Promise<number> => {
      issued.push(location);
      return location === 'healthy' ? Promise.resolve(1) : new Promise<number>((resolve) => (settleStuck = resolve));
    };

    for (let scrape = 0; scrape < 3; scrape += 1) {
      const reading = reader.read(['healthy', 'stuck'], read);
      if (scrape === 0) await time.expireWhenOnly(1);
      expect(await reading).toEqual([1]);
    }
    expect(issued.filter((location) => location === 'stuck')).toHaveLength(1);
    expect(issued.filter((location) => location === 'healthy')).toHaveLength(3);
    expect(logger.warnings).toEqual(Array.from({ length: 3 }, () => ({ event: 'metrics_gauge_location_failed', fields: { gauge: 'test', error: 'GaugeReadTimeoutError' } })));

    settleStuck(2);
    await new Promise((resolve) => setImmediate(resolve));
    expect(await reader.read(['healthy', 'stuck'], (location) => (issued.push(location), Promise.resolve(location === 'healthy' ? 1 : 2)))).toEqual([1, 2]);
    expect(issued.filter((location) => location === 'stuck')).toHaveLength(2);
  });

  it('fails with the first fault when no location could be read', async () => {
    const reader = new EachLocationReader<string>('test', new FakeAppLogger());
    await expect(reader.read(['refusing'], () => Promise.reject(Object.assign(new Error('down'), { code: 'ECONNREFUSED' })))).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});
