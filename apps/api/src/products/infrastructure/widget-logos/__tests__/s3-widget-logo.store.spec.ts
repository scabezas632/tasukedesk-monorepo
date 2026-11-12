import { S3Client } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryWidgetLogoStore } from '../../../../../test/in-memory/in-memory-widget-logo-store.js';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeS3Server } from '../../../../../test/support/fake-s3-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { S3WidgetLogoStore } from '../s3-widget-logo.store.js';
import type { S3WidgetLogoStoreOptions } from '../s3-widget-logo.store.js';
import { widgetLogoStoreContract } from './widget-logo-store.contract.js';

const LOGO = { bytes: Uint8Array.of(0x52, 0x49, 0x46, 0x46, 1), contentType: 'image/webp' } as const;

describe('InMemoryWidgetLogoStore', () => {
  widgetLogoStoreContract(() => new InMemoryWidgetLogoStore());
});

describe('S3WidgetLogoStore (ADR-0107 §21: the attachments bucket, in a space of its own; here an S3-compatible server in the test process)', () => {
  const server = new FakeS3Server();
  let endpoint: string;
  const options: S3WidgetLogoStoreOptions = { bucket: 'tasuke-attachments', prefix: 'org-files' };
  const client = (): S3Client =>
    new S3Client({ region: 'eu-west-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });

  beforeAll(async () => {
    endpoint = await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });
  afterEach(() => {
    server.reset();
  });

  widgetLogoStoreContract(() => new S3WidgetLogoStore(client(), options));

  it('keys a logo by prefix, organization and reference under widget-logos/, as WebP and encrypted, never a name', async () => {
    const ref = await new S3WidgetLogoStore(client(), options).put(TEST_TENANT_ID, LOGO);
    expect(server.keys()).toEqual([`tasuke-attachments/org-files/${TEST_TENANT_ID}/widget-logos/${ref}`]);
    expect(server.puts.map((put) => [put.contentType, put.encryption.algorithm])).toEqual([['image/webp', 'AES256']]);
  });

  it('asks for SSE-KMS with the attachments key when one is configured', async () => {
    await new S3WidgetLogoStore(client(), { ...options, kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' }).put(TEST_TENANT_ID, LOGO);
    expect(server.puts.map((put) => put.encryption)).toEqual([{ algorithm: 'aws:kms', kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' }]);
  });

  it('answers None for a missing object the role may not list (403, SP-10)', async () => {
    server.denyListing = true;
    expect((await new S3WidgetLogoStore(client(), options).open(TEST_TENANT_ID, `${'a'.repeat(32)}-${'b'.repeat(16)}` as never)).isNone()).toBe(true);
  });

  it('logs a constant warning, with the S3 code only, for a 403 it answers as None, so a key policy that denies the read is visible', async () => {
    const logger = new FakeAppLogger();
    const store = new S3WidgetLogoStore(client(), options, logger);
    const ref = await store.put(TEST_TENANT_ID, LOGO);
    server.deny.add('GET');
    expect((await store.open(TEST_TENANT_ID, ref)).isNone()).toBe(true);
    expect(logger.warnings).toEqual([{ event: 'widget_logo_read_forbidden', fields: { code: 'AccessDenied' } }]);
    expect(JSON.stringify(logger.warnings)).not.toMatch(new RegExp(`${TEST_TENANT_ID}|${ref}`));
  });

  it('logs nothing for a plain missing object (404)', async () => {
    const logger = new FakeAppLogger();
    expect((await new S3WidgetLogoStore(client(), options, logger).open(TEST_TENANT_ID, `${'a'.repeat(32)}-${'b'.repeat(16)}` as never)).isNone()).toBe(true);
    expect(logger.warnings).toEqual([]);
  });

  it('never sends a request for a reference it does not make', async () => {
    // Nothing listens on this endpoint: any request would throw.
    const unreachable = new S3Client({ region: 'eu-west-1', endpoint: 'http://127.0.0.1:1', forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });
    const store = new S3WidgetLogoStore(unreachable, options);
    expect((await store.open(TEST_TENANT_ID, '../avatars/x' as never)).isNone()).toBe(true);
    await store.delete(TEST_TENANT_ID, '../avatars/x' as never);
  });
});
