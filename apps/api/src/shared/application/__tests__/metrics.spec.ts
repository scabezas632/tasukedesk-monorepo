import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { cachedRead, counter, gauge, GAUGE_READ_MAX_MS, GaugeReadTimeoutError, histogram, OTHER_LABEL_VALUE, safeLabels } from '../metrics.js';

const outcomes = counter('tasuke_test_runs_total', 'Runs by outcome.', { outcome: { oneOf: ['COMPLETED', 'FAILED'] } });
const routes = histogram('tasuke_test_duration_seconds', 'Durations by route.', { route: { shape: 'route' } }, [0.1, 1]);
const backlog = gauge('tasuke_test_backlog', 'Backlog by task type.', { type: { shape: 'task-type' } });

describe('metric definitions: the name is the contract of a series', () => {
  it('accepts a snake-case name under the tasuke_ prefix', () => {
    expect(outcomes).toMatchObject({ kind: 'counter', name: 'tasuke_test_runs_total' });
    expect(routes).toMatchObject({ kind: 'histogram', buckets: [0.1, 1] });
    expect(backlog).toMatchObject({ kind: 'gauge' });
  });

  it.each(['runs_total', 'tasuke_Runs', 'tasuke-runs', 'tasuke_'])('refuses the name %s', (name) => {
    expect(() => counter(name, 'help', {})).toThrow(RangeError);
  });

  it('refuses a counter that does not end in _total and buckets that do not grow', () => {
    expect(() => counter('tasuke_test_runs', 'help', {})).toThrow(RangeError);
    expect(() => histogram('tasuke_test_seconds', 'help', {}, [1, 0.5])).toThrow(RangeError);
  });

  it('refuses a label name that is not snake case', () => {
    expect(() => counter('tasuke_test_x_total', 'help', { 'Status-Class': { oneOf: ['2xx'] } })).toThrow(RangeError);
  });
});

describe('safeLabels: a label value outside its rule never becomes a series (golden rule 7)', () => {
  it('keeps a value of a closed set and turns anything else into other', () => {
    expect(safeLabels(outcomes, { outcome: 'FAILED' })).toEqual({ outcome: 'FAILED' });
    expect(safeLabels(outcomes, { outcome: 'jane@example.test' })).toEqual({ outcome: OTHER_LABEL_VALUE });
  });

  it('keeps a route template and refuses a path with values in it', () => {
    expect(safeLabels(routes, { route: '/v1/tickets/:ticketId' })).toEqual({ route: '/v1/tickets/:ticketId' });
    expect(safeLabels(routes, { route: 'unmatched' })).toEqual({ route: 'unmatched' });
    expect(safeLabels(routes, { route: '/v1/contacts/jane@example.test' })).toEqual({ route: OTHER_LABEL_VALUE });
    expect(safeLabels(routes, { route: '/v1/tickets?q=x' })).toEqual({ route: OTHER_LABEL_VALUE });
    expect(safeLabels(routes, { route: `/${'a'.repeat(200)}` })).toEqual({ route: OTHER_LABEL_VALUE });
  });

  it('keeps a task type and refuses anything else', () => {
    expect(safeLabels(backlog, { type: 'ticketing.deliver-reply' })).toEqual({ type: 'ticketing.deliver-reply' });
    expect(safeLabels(backlog, { type: '0190f3a2-0000-7000-8000-000000000001' })).toEqual({ type: OTHER_LABEL_VALUE });
  });

  it('drops a label the definition does not declare', () => {
    expect(safeLabels(outcomes, { outcome: 'COMPLETED', ticketId: 'x' } as never)).toEqual({ outcome: 'COMPLETED' });
  });
});

describe('cachedRead: a gauge that costs a query is read at most once per window', () => {
  it('answers the cached readings until the window passes, then reads again', async () => {
    const clock = new FakeClock(new Date('2026-10-13T10:00:00Z'));
    let reads = 0;
    const read = cachedRead(() => {
      reads += 1;
      return Promise.resolve([{ value: reads, labels: {} }]);
    }, { clock, ttlMs: 15_000 });

    expect(await read()).toEqual([{ value: 1, labels: {} }]);
    clock.advance({ milliseconds: 14_999 });
    expect(await read()).toEqual([{ value: 1, labels: {} }]);
    clock.advance({ milliseconds: 1 });
    expect(await read()).toEqual([{ value: 2, labels: {} }]);
  });

  it('shares one read between scrapes that arrive together, and never caches a failure', async () => {
    const clock = new FakeClock(new Date('2026-10-13T10:00:00Z'));
    let reads = 0;
    let fail = true;
    const read = cachedRead(() => {
      reads += 1;
      return fail ? Promise.reject(new Error('down')) : Promise.resolve([]);
    }, { clock, ttlMs: 15_000 });

    await expect(Promise.all([read(), read()])).rejects.toThrow('down');
    expect(reads).toBe(1);
    fail = false;
    await expect(read()).resolves.toEqual([]);
    expect(reads).toBe(2);
  });

  describe('a read that never settles', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    // A hung query must not hang every later scrape on the same shared read: it is abandoned at its time limit, for every scrape that shared it.
    it('is abandoned at its time limit, for every scrape that shared it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const clock = new FakeClock(new Date('2026-10-13T10:00:00Z'));
      const read = cachedRead(() => new Promise<never>(() => undefined), { clock, ttlMs: 15_000 });

      const first = expect(read()).rejects.toBeInstanceOf(GaugeReadTimeoutError);
      const second = expect(read()).rejects.toBeInstanceOf(GaugeReadTimeoutError);
      await vi.advanceTimersByTimeAsync(GAUGE_READ_MAX_MS);
      await first;
      await second;
    });

    // An abandoned read is not cancelled: issuing another one on every scrape would pile them up on a database that never answers.
    it('is never issued again while it has not settled: later scrapes wait on it, and the one after it settles reads again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const clock = new FakeClock(new Date('2026-10-13T10:00:00Z'));
      let reads = 0;
      let settle: (value: Array<{ value: number; labels: Record<string, never> }>) => void = () => undefined;
      const read = cachedRead(() => {
        reads += 1;
        return reads === 1 ? new Promise((resolve) => (settle = resolve)) : Promise.resolve([{ value: reads, labels: {} }]);
      }, { clock, ttlMs: 15_000 });

      for (let scrape = 0; scrape < 3; scrape += 1) {
        const abandoned = expect(read()).rejects.toBeInstanceOf(GaugeReadTimeoutError);
        await vi.advanceTimersByTimeAsync(GAUGE_READ_MAX_MS);
        await abandoned;
        clock.advance({ seconds: 15 });
      }
      expect(reads).toBe(1);

      const late = read();
      settle([{ value: 1, labels: {} }]);
      expect(await late).toEqual([{ value: 1, labels: {} }]);
      clock.advance({ seconds: 15 });
      expect(await read()).toEqual([{ value: 2, labels: {} }]);
      expect(reads).toBe(2);
    });
  });
});
