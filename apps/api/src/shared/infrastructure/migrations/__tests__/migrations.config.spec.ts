import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseMigrationsEnv } from '../migrations.config.js';

describe('migrations configuration', () => {
  it('runs migrations at boot, refuses a downgrade and records no version by default', () => {
    expect(parseMigrationsEnv({})).toEqual({ autoRun: true, allowDowngrade: false });
  });

  it.each([
    ['true', { MIGRATIONS_AUTO_RUN: 'true' }, true],
    ['false', { MIGRATIONS_AUTO_RUN: 'false' }, false],
    ['empty', { MIGRATIONS_AUTO_RUN: '' }, true],
    ['padded', { MIGRATIONS_AUTO_RUN: ' false ' }, false],
  ])('reads MIGRATIONS_AUTO_RUN=%s', (_, env, expected) => {
    expect(parseMigrationsEnv(env).autoRun).toBe(expected);
  });

  it('allows a downgrade only when MIGRATIONS_ALLOW_DOWNGRADE is exactly true', () => {
    expect(parseMigrationsEnv({ MIGRATIONS_ALLOW_DOWNGRADE: 'true' }).allowDowngrade).toBe(true);
    expect(parseMigrationsEnv({ MIGRATIONS_ALLOW_DOWNGRADE: 'false' }).allowDowngrade).toBe(false);
  });

  it('records TASUKE_VERSION, the version the image was built as', () => {
    expect(parseMigrationsEnv({ TASUKE_VERSION: '1.4.0-rc.1+build.7' }).appVersion).toBe('1.4.0-rc.1+build.7');
  });

  it.each([
    ['MIGRATIONS_AUTO_RUN', { MIGRATIONS_AUTO_RUN: 'yes' }],
    ['MIGRATIONS_ALLOW_DOWNGRADE', { MIGRATIONS_ALLOW_DOWNGRADE: '1' }],
    ['TASUKE_VERSION', { TASUKE_VERSION: 'v1 with spaces' }],
    ['TASUKE_VERSION', { TASUKE_VERSION: 'x'.repeat(65) }],
  ])('fails the boot on a malformed %s, naming the variable only', (variable, env) => {
    let error: unknown;
    try {
      parseMigrationsEnv(env);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as InvalidEnvironmentError).variables).toEqual([variable]);
  });
});
