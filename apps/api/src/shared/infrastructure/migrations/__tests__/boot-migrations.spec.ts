import { describe, expect, it, vi } from 'vitest';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { GAUGE_READ_MAX_MS } from '../../../application/metrics.js';
import { BootMigrations, MIGRATIONS_PENDING } from '../boot-migrations.js';

describe('BootMigrations', () => {
  it('runs the migrations at boot when MIGRATIONS_AUTO_RUN is on', async () => {
    const runner = { run: vi.fn(() => Promise.resolve({ applied: [] })), pendingCount: () => Promise.resolve(0) };
    await new BootMigrations(runner, { autoRun: true }).run();
    expect(runner.run).toHaveBeenCalledTimes(1);
  });

  it('leaves them to the migrate command when MIGRATIONS_AUTO_RUN is false', async () => {
    const runner = { run: vi.fn(() => Promise.resolve({ applied: [] })), pendingCount: () => Promise.resolve(0) };
    await new BootMigrations(runner, { autoRun: false }).run();
    expect(runner.run).not.toHaveBeenCalled();
  });

  describe('the pending migrations gauge (SP-14)', () => {
    it('reports the migrations still pending once the boot step ran: those the migrate command has yet to apply', async () => {
      const metrics = new FakeMetrics();
      const boot = new BootMigrations({ run: () => Promise.resolve({ applied: [] }), pendingCount: () => Promise.resolve(2) }, { autoRun: false }, metrics);
      expect(await metrics.read(MIGRATIONS_PENDING)).toEqual([]);
      await boot.run();
      expect(await metrics.read(MIGRATIONS_PENDING)).toEqual([{ value: 2, labels: {} }]);
    });

    it('counts after running them when MIGRATIONS_AUTO_RUN is on', async () => {
      const metrics = new FakeMetrics();
      const order: string[] = [];
      const runner = {
        run: () => {
          order.push('run');
          return Promise.resolve({ applied: [] });
        },
        pendingCount: () => {
          order.push('count');
          return Promise.resolve(0);
        },
      };
      await new BootMigrations(runner, { autoRun: true }, metrics).run();
      expect(order).toEqual(['run', 'count']);
      expect(await metrics.read(MIGRATIONS_PENDING)).toEqual([{ value: 0, labels: {} }]);
    });

    it('never fails the boot because the count failed: the gauge stays without a series', async () => {
      const metrics = new FakeMetrics();
      const boot = new BootMigrations({ run: () => Promise.resolve({ applied: [] }), pendingCount: () => Promise.reject(new Error('down')) }, { autoRun: false }, metrics);
      await expect(boot.run()).resolves.toBeUndefined();
      expect(await metrics.read(MIGRATIONS_PENDING)).toEqual([]);
    });

    // The count only feeds a gauge: a location that never answers must not hold the connection lifecycle (and readiness) for longer than a gauge read.
    it('abandons a count that does not settle within the time limit of a gauge read: the boot goes on and the gauge stays without a series', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const metrics = new FakeMetrics();
        const boot = new BootMigrations({ run: () => Promise.resolve({ applied: [] }), pendingCount: () => new Promise<never>(() => undefined) }, { autoRun: false }, metrics);
        const done = boot.run();
        await vi.advanceTimersByTimeAsync(GAUGE_READ_MAX_MS);
        await expect(done).resolves.toBeUndefined();
        expect(await metrics.read(MIGRATIONS_PENDING)).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
