import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AttachmentContentKey } from '../../../application/ports/attachment.store.js';
import { AttachmentStoreProbeError } from '../attachment-store.probe.js';
import { FallbackAttachmentStore } from '../fallback-attachment.store.js';
import { attachmentStoreContract, readAll } from './attachment-store.contract.js';

const keyOf = (): AttachmentContentKey => ({ tenantId: TEST_TENANT_ID, attachmentId: randomUUID() });
const PNG = { contentType: 'image/png' };

function transition(): { current: InMemoryAttachmentStore; previous: InMemoryAttachmentStore; store: FallbackAttachmentStore } {
  const current = new InMemoryAttachmentStore();
  const previous = new InMemoryAttachmentStore();
  return { current, previous, store: new FallbackAttachmentStore({ current, previous }) };
}

async function probeFailureOf(store: FallbackAttachmentStore): Promise<unknown> {
  return store.probe().then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('FallbackAttachmentStore (ADR-0072 §4: the current store, reading what is not there yet from the previous one)', () => {
  attachmentStoreContract(() => transition().store);

  it('writes only to the current store', async () => {
    const { current, previous, store } = transition();
    const key = keyOf();
    await store.put(key, [Buffer.from('new upload')], PNG);
    expect(current.has(key)).toBe(true);
    expect(previous.has(key)).toBe(false);
  });

  it('reads from the previous store what the current one does not have yet', async () => {
    const { previous, store } = transition();
    const key = keyOf();
    await previous.put(key, [Buffer.from('uploaded before the change')], PNG);
    const opened = await store.open(key);
    expect(opened.isSome()).toBe(true);
    expect((await readAll(opened.unwrap())).toString()).toBe('uploaded before the change');
  });

  it('prefers the current store when both have the content (already copied)', async () => {
    const { current, previous, store } = transition();
    const key = keyOf();
    await previous.put(key, [Buffer.from('old copy')], PNG);
    await current.put(key, [Buffer.from('copied')], PNG);
    expect((await readAll((await store.open(key)).unwrap())).toString()).toBe('copied');
  });

  it('answers None when neither store has the content', async () => {
    const { store } = transition();
    expect((await store.open(keyOf())).isNone()).toBe(true);
  });

  it('deletes in both stores, whichever has the content', async () => {
    const { current, previous, store } = transition();
    const key = keyOf();
    await previous.put(key, [Buffer.from('old')], PNG);
    await current.put(key, [Buffer.from('copied')], PNG);
    await store.delete(key);
    expect(current.has(key)).toBe(false);
    expect(previous.has(key)).toBe(false);
    expect(current.deleted).toEqual([key]);
    expect(previous.deleted).toEqual([key]);
  });

  describe('its readiness probe runs on both stores', () => {
    it('passes when both stores pass, having probed each one', async () => {
      const { current, previous, store } = transition();
      await store.probe();
      expect(current.probes).toBe(1);
      expect(previous.probes).toBe(1);
    });

    it.each<['current' | 'previous']>([['current'], ['previous']])('names the %s store when it fails, keeping its code and permission', async (which) => {
      const stores = transition();
      stores[which].failProbeWith = new AttachmentStoreProbeError('S3_GET_OBJECT_DENIED', 'The attachment store cannot read s3://bucket/attachments/*: grant s3:GetObject', { permission: 's3:GetObject' });
      const failure = await probeFailureOf(stores.store);
      expect(failure).toBeInstanceOf(AttachmentStoreProbeError);
      expect(failure).toMatchObject({ code: 'S3_GET_OBJECT_DENIED', permission: 's3:GetObject', message: `The ${which} attachment store failed its probe: The attachment store cannot read s3://bucket/attachments/*: grant s3:GetObject` });
    });

    it('classifies an unexpected failure of a store as unavailable, still naming the store', async () => {
      const stores = transition();
      stores.previous.failProbeWith = new Error('socket hang up');
      const failure = await probeFailureOf(stores.store);
      expect(failure).toMatchObject({ code: 'ATTACHMENT_STORE_UNAVAILABLE', permission: undefined, message: 'The previous attachment store failed its probe' });
    });

    it('reports the current store first when both fail', async () => {
      const stores = transition();
      stores.current.failProbeWith = new AttachmentStoreProbeError('GRIDFS_UNAVAILABLE', 'GridFS is down');
      stores.previous.failProbeWith = new AttachmentStoreProbeError('S3_UNAVAILABLE', 'S3 is down');
      expect(await probeFailureOf(stores.store)).toMatchObject({ code: 'GRIDFS_UNAVAILABLE', message: 'The current attachment store failed its probe: GridFS is down' });
    });
  });
});
