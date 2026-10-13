import { S3Client } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { FakeS3Server } from '../../../../../test/support/fake-s3-server.js';
import type { S3Operation } from '../../../../../test/support/fake-s3-server.js';
import { AttachmentStoreProbeError, AttachmentStoreReadiness, PROBE_TIMEOUT_MS, PROBE_VALIDITY_MS } from '../attachment-store.probe.js';
import type { AttachmentStoreProbe } from '../attachment-store.probe.js';
import { ATTACHMENT_STORE_UP, registerAttachmentStoreGauge } from '../attachment-store.metrics.js';
import { S3AttachmentStore } from '../s3-attachment.store.js';

describe('the readiness probe of the attachment store (P10: a role that misses a permission says which)', () => {
  const server = new FakeS3Server();
  let store: S3AttachmentStore;

  beforeAll(async () => {
    const endpoint = await server.start();
    const client = new S3Client({ region: 'eu-west-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });
    store = new S3AttachmentStore(client, { bucket: 'tasuke-attachments', prefix: 'org-files' });
  });
  afterAll(async () => {
    await server.stop();
  });
  afterEach(() => {
    server.reset();
  });

  it('writes, reads and deletes an object of its own under the prefix, and leaves nothing behind', async () => {
    await store.probe();
    expect(server.puts.map((put) => put.key)).toEqual([expect.stringMatching(/^tasuke-attachments\/org-files\/_readiness\/[0-9a-f-]{36}$/)]);
    expect(server.keys()).toEqual([]);
  });

  it.each<[S3Operation, string, string]>([
    ['PUT', 'S3_PUT_OBJECT_DENIED', 's3:PutObject'],
    ['GET', 'S3_GET_OBJECT_DENIED', 's3:GetObject'],
    ['DELETE', 'S3_DELETE_OBJECT_DENIED', 's3:DeleteObject'],
  ])('names the missing permission when %s is denied', async (operation, code, permission) => {
    server.deny.add(operation);
    const failure = await store.probe().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(AttachmentStoreProbeError);
    expect(failure).toMatchObject({ code, permission, message: expect.stringContaining(permission) as unknown });
  });

  describe('as part of the readiness of the API', () => {
    const clock = new FakeClock();
    class CountingProbe implements AttachmentStoreProbe {
      runs = 0;
      failWith: Error | undefined;
      probe(): Promise<void> {
        this.runs += 1;
        return this.failWith === undefined ? Promise.resolve() : Promise.reject(this.failWith);
      }
    }

    it('gives up on a store that does not answer, so readiness never hangs, and says so with its own code', async () => {
      const hanging: AttachmentStoreProbe = { probe: () => new Promise<void>(() => undefined) };
      const logger = new FakeAppLogger();
      const readiness = new AttachmentStoreReadiness(hanging, clock, logger, { timeoutMs: 20 });
      await expect(readiness.check()).rejects.toMatchObject({ name: 'AttachmentStoreProbeError', code: 'ATTACHMENT_STORE_TIMEOUT' });
      expect(logger.warnings).toEqual([{ event: 'attachment_store_probe_failed', fields: { code: 'ATTACHMENT_STORE_TIMEOUT' } }]);
    });

    it('waits 5 seconds for the store by default', () => {
      expect(PROBE_TIMEOUT_MS).toBe(5000);
    });

    it('trusts a passed probe for a while instead of writing an object on every check', async () => {
      const probe = new CountingProbe();
      const readiness = new AttachmentStoreReadiness(probe, clock, new FakeAppLogger());
      await readiness.check();
      clock.advance({ milliseconds: PROBE_VALIDITY_MS - 1 });
      await readiness.check();
      expect(probe.runs).toBe(1);
      clock.advance({ milliseconds: 1 });
      await readiness.check();
      expect(probe.runs).toBe(2);
    });

    it('fails readiness while the probe fails, logs the code and the permission once, and recovers', async () => {
      const probe = new CountingProbe();
      const logger = new FakeAppLogger();
      const readiness = new AttachmentStoreReadiness(probe, clock, logger);
      probe.failWith = new AttachmentStoreProbeError('S3_GET_OBJECT_DENIED', 'cannot read: grant s3:GetObject', { permission: 's3:GetObject' });
      await expect(readiness.check()).rejects.toBeInstanceOf(AttachmentStoreProbeError);
      await expect(readiness.check()).rejects.toBeInstanceOf(AttachmentStoreProbeError);
      expect(logger.warnings).toEqual([{ event: 'attachment_store_probe_failed', fields: { code: 'S3_GET_OBJECT_DENIED', permission: 's3:GetObject' } }]);
      probe.failWith = undefined;
      await readiness.check();
      expect(logger.infos.map((line) => line.event)).toEqual(['attachment_store_probe_passed']);
    });

    it('exposes the outcome of the last probe as a gauge (SP-14): none before the first probe, 0 while it fails, 1 once it passes', async () => {
      const probe = new CountingProbe();
      const readiness = new AttachmentStoreReadiness(probe, clock, new FakeAppLogger());
      const metrics = new FakeMetrics();
      registerAttachmentStoreGauge(metrics, readiness);
      expect(await metrics.read(ATTACHMENT_STORE_UP)).toEqual([]);
      probe.failWith = new AttachmentStoreProbeError('S3_PUT_OBJECT_DENIED', 'cannot write: grant s3:PutObject', { permission: 's3:PutObject' });
      await expect(readiness.check()).rejects.toBeInstanceOf(AttachmentStoreProbeError);
      expect(await metrics.read(ATTACHMENT_STORE_UP)).toEqual([{ value: 0, labels: {} }]);
      probe.failWith = undefined;
      await readiness.check();
      expect(await metrics.read(ATTACHMENT_STORE_UP)).toEqual([{ value: 1, labels: {} }]);
    });
  });
});
