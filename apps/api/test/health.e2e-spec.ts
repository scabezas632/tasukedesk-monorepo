import { Test } from '@nestjs/testing';
import { problemDetailsSchema, readinessStatusSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { InvalidEnvironmentError } from '../src/config/env.js';
import { MongoConnectionLifecycle } from '../src/shared/infrastructure/persistence/mongo-connection.lifecycle.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { createTestApp } from './support/app.js';
import { FakeS3Server } from './support/fake-s3-server.js';
import { DEFAULT_ATTACHMENTS_CONFIG } from '../src/ticketing/infrastructure/attachments/attachments.config.js';
import type { TestApp } from './support/app.js';

describe('health endpoints', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.close();
  });

  const http = () => request(testApp.app.getHttpServer());

  describe('GET /v1/health (liveness)', () => {
    it('answers liveness without any infrastructure dependency', async () => {
      const res = await http().get('/v1/health').expect(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.body).toEqual({ status: 'ok' });
    });

    it('is not exposed outside the versioned path', async () => {
      await http().get('/health').expect(404);
    });
  });

  describe('GET /v1/health/ready (readiness)', () => {
    it('answers 200 while MongoDB answers', async () => {
      const res = await http().get('/v1/health/ready').expect(200);
      expect(res.headers['content-type']).toContain('application/json');
      expect(readinessStatusSchema.parse(res.body)).toEqual({ status: 'ready' });
    });
  });
});

describe('readiness when MongoDB is gone', () => {
  it('answers a 503 problem+json, keeps liveness at 200 and leaks nothing about the dependency', async () => {
    const testApp = await createTestApp();
    try {
      await testApp.get<Connection>(MONGO_CONNECTION).close(); // what a lost database looks like to the probe
      const http = request(testApp.app.getHttpServer());

      const ready = await http.get('/v1/health/ready').expect(503);
      expect(ready.headers['content-type']).toContain('application/problem+json');
      expect(problemDetailsSchema.parse(ready.body)).toMatchObject({ status: 503, title: 'Service Unavailable', instance: '/v1/health/ready' });
      expect(JSON.stringify(ready.body)).not.toMatch(/mongo/i);

      await http.get('/v1/health').expect(200, { status: 'ok' });
    } finally {
      await testApp.close();
    }
  });
});

describe('readiness with an attachment store the role cannot write to (P10)', () => {
  const server = new FakeS3Server();
  const saved = { id: process.env['AWS_ACCESS_KEY_ID'], secret: process.env['AWS_SECRET_ACCESS_KEY'] };
  let endpoint: string;
  beforeAll(async () => {
    endpoint = await server.start();
    // The default credential chain of the SDK (what IRSA feeds on EKS) reads these here.
    process.env['AWS_ACCESS_KEY_ID'] = 'test';
    process.env['AWS_SECRET_ACCESS_KEY'] = 'test';
  });
  afterAll(async () => {
    await server.stop();
    for (const [name, value] of [['AWS_ACCESS_KEY_ID', saved.id], ['AWS_SECRET_ACCESS_KEY', saved.secret]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('answers 503 while s3:PutObject is denied, and 200 once the role may write, read and delete', async () => {
    server.deny.add('PUT');
    const testApp = await createTestApp({ attachments: { ...DEFAULT_ATTACHMENTS_CONFIG, store: 's3', s3: { bucket: 'tasuke-attachments', region: 'eu-west-1', prefix: 'org-files', endpoint } } });
    try {
      const http = request(testApp.app.getHttpServer());
      const ready = await http.get('/v1/health/ready').expect(503);
      expect(JSON.stringify(ready.body)).not.toMatch(/s3|bucket/i);
      server.deny.clear();
      await http.get('/v1/health/ready').expect(200);
      expect(server.keys()).toEqual([]);
    } finally {
      await testApp.close();
    }
  });
});

describe('shutdown', () => {
  it('stops the dispatcher and closes the Mongo connection', async () => {
    const testApp = await createTestApp();
    const connection = testApp.get<Connection>(MONGO_CONNECTION);
    expect(connection.readyState).toBe(1);
    await testApp.close();
    expect(connection.readyState).toBe(0);
  });
});

describe('boot', () => {
  const saved = process.env['MONGODB_URI'];
  beforeEach(() => {
    delete process.env['MONGODB_URI'];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env['MONGODB_URI'];
    else process.env['MONGODB_URI'] = saved;
  });

  it('fails when MONGODB_URI is missing', async () => {
    await expect(Test.createTestingModule({ imports: [AppModule] }).compile()).rejects.toThrow(InvalidEnvironmentError);
  });

  it('fails when MONGODB_URI is malformed, without echoing it', async () => {
    process.env['MONGODB_URI'] = 'postgres://user:s3cr3t@localhost/db';
    const error = await Test.createTestingModule({ imports: [AppModule] }).compile().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidEnvironmentError);
    expect((error as Error).message).not.toContain('s3cr3t');
  });

  it('fails the boot when MongoDB is unreachable, without echoing the connection string', async () => {
    const shutdown = vi.spyOn(MongoConnectionLifecycle.prototype, 'onApplicationShutdown');
    const attempt = createTestApp({ uri: 'mongodb://user:s3cr3t@127.0.0.1:1/tasuke', serverSelectionTimeoutMs: 300 });
    const error = await attempt.catch((e: unknown) => e);
    expect(shutdown).toHaveBeenCalled(); // the half-started app was closed, not leaked
    shutdown.mockRestore();
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('Cannot connect to MongoDB');
    expect(String((error as Error).stack)).not.toContain('s3cr3t');
  });
});
