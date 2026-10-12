import { describe, expect, it } from 'vitest';
import { ReadinessChecks } from '../readiness-probe.js';
import type { ReadinessProbe } from '../readiness-probe.js';

const probe = (outcome: Error | undefined, log: string[], name: string): ReadinessProbe => ({
  check: () => {
    log.push(name);
    return outcome === undefined ? Promise.resolve() : Promise.reject(outcome);
  },
});

describe('ReadinessChecks: the readiness of the API is every dependency it registered', () => {
  it('passes when every check passes, in the order they were registered', async () => {
    const log: string[] = [];
    const checks = new ReadinessChecks(probe(undefined, log, 'mongo'));
    checks.register(probe(undefined, log, 'attachments'));
    await checks.check();
    expect(log).toEqual(['mongo', 'attachments']);
  });

  it('fails with the first failure and does not ask the rest (MongoDB first: nothing works without it)', async () => {
    const log: string[] = [];
    const down = new Error('MongoDB is not connected');
    const checks = new ReadinessChecks(probe(down, log, 'mongo'));
    checks.register(probe(undefined, log, 'attachments'));
    await expect(checks.check()).rejects.toBe(down);
    expect(log).toEqual(['mongo']);
  });
});
