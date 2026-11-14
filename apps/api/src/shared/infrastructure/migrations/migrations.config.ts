import { registerAs } from '@nestjs/config';
import { parseAppVersion } from '../../../config/app-version.config.js';
import { InvalidEnvironmentError } from '../../../config/env.js';

export interface MigrationsConfig {
  /** `MIGRATIONS_AUTO_RUN` (default true): the API runs the pending migrations at boot, before it serves. False: only `migrate` runs them (docs/14). */
  readonly autoRun: boolean;
  /**
   * `MIGRATIONS_ALLOW_DOWNGRADE` (default false): start although a database records a migration this build does not know (a newer version ran). Only for
   * an operator who knows the newer migrations left data this version reads correctly; otherwise the answer is restoring the backup.
   */
  readonly allowDowngrade: boolean;
  /** `TASUKE_VERSION` (optional, set by the image build): recorded with every migration applied. */
  readonly appVersion?: string;
}

function parseBoolean(env: NodeJS.ProcessEnv, variable: string, fallback: boolean): boolean {
  const raw = env[variable]?.trim() ?? '';
  if (raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new InvalidEnvironmentError([variable]);
}

/** A malformed value fails the boot, naming the variable only. */
export function parseMigrationsEnv(env: NodeJS.ProcessEnv): MigrationsConfig {
  const autoRun = parseBoolean(env, 'MIGRATIONS_AUTO_RUN', true);
  const allowDowngrade = parseBoolean(env, 'MIGRATIONS_ALLOW_DOWNGRADE', false);
  const version = parseAppVersion(env);
  return { autoRun, allowDowngrade, ...(version !== undefined && { appVersion: version }) };
}

/** Typed `migrations` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const migrationsConfig = registerAs('migrations', (): MigrationsConfig => parseMigrationsEnv(process.env));
