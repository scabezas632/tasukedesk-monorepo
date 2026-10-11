import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';

/**
 * Where scheduled tasks run (ADR-0006, ADR-0031). The light profile runs the scheduler inside the API process, so it is on by default; a deployment with several
 * API replicas, or with a process of the `scheduler` role, turns it off where it must not run. Two runners are safe anyway (each claim is atomic): turning one
 * off saves polling, it is not what prevents duplicates.
 */
export interface SchedulerConfig {
  /** `SCHEDULER_ENABLED`: `true` (default) or `false`. */
  readonly enabled: boolean;
  /** `SCHEDULER_POLL_INTERVAL_MS`: how long the runner waits when nothing was due, 100 to 600000 (default 2000). */
  readonly pollIntervalMs: number;
  /** `SCHEDULER_CONCURRENCY`: tasks run at once by this process, 1 to 64 (default 4). */
  readonly concurrency: number;
}

export const DEFAULT_SCHEDULER_CONFIG: SchedulerConfig = { enabled: true, pollIntervalMs: 2000, concurrency: 4 };

/** Unset or empty: `fallback`. Anything but a whole number in [min, max] fails the boot, naming the variable only. */
function parseWholeNumber(env: NodeJS.ProcessEnv, variable: string, fallback: number, min: number, max: number): number {
  const raw = env[variable]?.trim() ?? '';
  if (raw === '') return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new InvalidEnvironmentError([variable]);
  return value;
}

function parseEnabled(env: NodeJS.ProcessEnv): boolean {
  const raw = env['SCHEDULER_ENABLED']?.trim().toLowerCase() ?? '';
  if (raw === '' || raw === 'true') return true;
  if (raw === 'false') return false;
  throw new InvalidEnvironmentError(['SCHEDULER_ENABLED']);
}

export function parseSchedulerEnv(env: NodeJS.ProcessEnv): SchedulerConfig {
  return {
    enabled: parseEnabled(env),
    pollIntervalMs: parseWholeNumber(env, 'SCHEDULER_POLL_INTERVAL_MS', DEFAULT_SCHEDULER_CONFIG.pollIntervalMs, 100, 600_000),
    concurrency: parseWholeNumber(env, 'SCHEDULER_CONCURRENCY', DEFAULT_SCHEDULER_CONFIG.concurrency, 1, 64),
  };
}

export const schedulerConfig = registerAs('scheduler', (): SchedulerConfig => parseSchedulerEnv(process.env));
