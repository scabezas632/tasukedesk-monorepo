import { Logger } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MongoConnectionLifecycle } from '../mongo-connection.lifecycle.js';

const config = { uri: 'mongodb://user:s3cr3t@db.internal:27017/tasuke', serverSelectionTimeoutMs: 1234 };

function setup(openUri: () => Promise<unknown> = () => Promise.resolve()) {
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
  return { calls, connection, lifecycle: new MongoConnectionLifecycle(connection as unknown as Connection, config, directory as unknown as Connection) };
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
    expect(calls.slice(1).sort()).toEqual(['init:DirectoryProduct', 'init:Inbox', 'init:Outbox']);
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
