import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_SCHEDULER_CONFIG, parseSchedulerEnv } from '../scheduler.config.js';

/** The variables the error names, or a note that it threw something else (or nothing). */
function refusedVariables(env: NodeJS.ProcessEnv): readonly string[] | string {
  try {
    parseSchedulerEnv(env);
    return 'accepted';
  } catch (error) {
    if (!(error instanceof InvalidEnvironmentError)) return 'another error';
    return error.variables;
  }
}

describe('scheduler environment (ADR-0006, ADR-0031)', () => {
  it('runs inside the API by default, polling every 2 s with 4 runs at once (the light profile)', () => {
    expect(parseSchedulerEnv({})).toEqual({ enabled: true, pollIntervalMs: 2000, concurrency: 4 });
    expect(DEFAULT_SCHEDULER_CONFIG).toEqual({ enabled: true, pollIntervalMs: 2000, concurrency: 4 });
  });

  it.each([
    ['false', false],
    [' FALSE ', false],
    ['true', true],
    ['True', true],
    ['', true],
  ])('reads SCHEDULER_ENABLED=%j as %s', (value, enabled) => {
    expect(parseSchedulerEnv({ SCHEDULER_ENABLED: value }).enabled).toBe(enabled);
  });

  it('reads the poll interval and the concurrency', () => {
    expect(parseSchedulerEnv({ SCHEDULER_POLL_INTERVAL_MS: '500', SCHEDULER_CONCURRENCY: '8' })).toEqual({ enabled: true, pollIntervalMs: 500, concurrency: 8 });
  });

  it.each([
    ['SCHEDULER_ENABLED', 'no'],
    ['SCHEDULER_ENABLED', '0'],
    ['SCHEDULER_POLL_INTERVAL_MS', 'often'],
    ['SCHEDULER_POLL_INTERVAL_MS', '50'],
    ['SCHEDULER_POLL_INTERVAL_MS', '600001'],
    ['SCHEDULER_POLL_INTERVAL_MS', '1500.5'],
    ['SCHEDULER_CONCURRENCY', '0'],
    ['SCHEDULER_CONCURRENCY', '65'],
  ])('refuses %s=%s at boot, naming the variable only', (variable, value) => {
    expect(refusedVariables({ [variable]: value })).toEqual([variable]);
  });
});
