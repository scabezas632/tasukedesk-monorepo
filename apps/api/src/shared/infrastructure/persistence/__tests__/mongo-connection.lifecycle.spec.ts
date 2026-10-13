import { Logger } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BootMigrations } from '../../migrations/boot-migrations.js';
import { MongoConnectionLifecycle } from '../mongo-connection.lifecycle.js';

const config = { uri: 'mongodb://user:s3cr3t@db.internal:27017/tasuke', serverSelectionTimeoutMs: 1234 };

function setup(openUri: () => Promise<unknown> = () => Promise.resolve(), { autoRun = true, migrate = () => Promise.resolve() }: { autoRun?: boolean; migrate?: () => Promise<void> } = {}) {
  const calls: string[] = [];
  const model = (name: string) => ({
    init: vi.fn(async () => {
      await Promise.resolve();
      calls.push(`init:${name}`);
    }),
  });
  const connection = {
    openUri: vi.fn(async (...args: unknown[]) => {
      calls.push('open');
      void args;
      await openUri();
    }),
    close: vi.fn(() => {
      calls.push('close');
      return Promise.resolve();
    }),
    models: { Outbox: model('Outbox'), Inbox: model('Inbox') },
  };
  // ADR-0030 §3: the directory database rides on the same client (`useDb`): it opens with the connection and has models of its own.
  const directory = { models: { DirectoryProduct: model('DirectoryProduct') } };
  const runner = {
    run: vi.fn(async () => {
      calls.push('migrate');
      await migrate();
    }),
    pendingCount: () => Promise.resolve(0),
  };
  const migrations = new BootMigrations(runner, { autoRun });
  return { calls, connection, runner, lifecycle: new MongoConnectionLifecycle(connection as unknown as Connection, config, directory as unknown as Connection, migrations) };
}

describe('MongoConnectionLifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the connection with the configured timeout and only then creates the indexes of every registered model', async () => {
    const { calls, connection, lifecycle } = setup();
    await lifecycle.onModuleInit();
    expect(connection.openUri).toHaveBeenCalledWith(config.uri, { serverSelectionTimeoutMS: 1234 });
    expect(calls[0]).toBe('open');
    expect(calls.slice(1, 4).sort()).toEqual(['init:DirectoryProduct', 'init:Inbox', 'init:Outbox']);
  });

  it('runs the data migrations after the indexes exist and before any other module starts (MIGRATIONS_AUTO_RUN)', async () => {
    const { calls, runner, lifecycle } = setup();
    await lifecycle.onModuleInit();
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)).toBe('migrate');
  });

  it('leaves the migrations to the `migrate` command when MIGRATIONS_AUTO_RUN is false', async () => {
    const { runner, lifecycle } = setup(undefined, { autoRun: false });
    await lifecycle.onModuleInit();
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('fails the boot when a migration fails: the app never serves on half-migrated data', async () => {
    const fatal = vi.spyOn(Logger.prototype, 'fatal').mockImplementation(() => undefined);
    const failure = Object.assign(new Error('Migration 2026-10-11-003-x failed on SHARED (MongoServerError 11000)'), { name: 'MigrationFailedError' });
    const { lifecycle } = setup(undefined, { migrate: () => Promise.reject(failure) });

    await expect(lifecycle.onModuleInit()).rejects.toBe(failure);
    expect(fatal).toHaveBeenCalledWith('migrations_failed error=MigrationFailedError');
  });

  it('fails the boot with a classification only: the driver message can echo the connection string', async () => {
    const fatal = vi.spyOn(Logger.prototype, 'fatal').mockImplementation(() => undefined);
    const cause = Object.assign(new Error(`getaddrinfo ENOTFOUND ${config.uri}`), { name: 'MongoServerSelectionError', code: 'ENOTFOUND' });
    const { calls, lifecycle } = setup(() => Promise.reject(cause));

    const error = await lifecycle.onModuleInit().catch((e: unknown) => e);

    expect((error as Error).message).toBe('Cannot connect to MongoDB (MongoServerSelectionError ENOTFOUND)');
    expect((error as Error).cause).toBeUndefined();
    expect(JSON.stringify(fatal.mock.calls)).not.toMatch(/s3cr3t|db\.internal/);
    expect(fatal).toHaveBeenCalledWith('mongo_connect_failed error=MongoServerSelectionError ENOTFOUND');
    expect(calls).toEqual(['open']); // no model initialised on a connection that never opened
  });

  it('closes the connection on shutdown', async () => {
    const { connection, lifecycle } = setup();
    await lifecycle.onApplicationShutdown();
    expect(connection.close).toHaveBeenCalledTimes(1);
  });
});
