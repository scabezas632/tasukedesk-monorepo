import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AttachmentContentKey, AttachmentStore } from '../../../application/ports/attachment.store.js';

/** Bytes in chunks that arrive one at a time, as a request body or a store stream hands them over. */
async function* chunksOf(bytes: Uint8Array, size = 64 * 1024): AsyncIterable<Uint8Array> {
  for (let offset = 0; offset < bytes.length; offset += size) yield await Promise.resolve(bytes.subarray(offset, offset + size));
}

export async function readAll(content: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of content) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const keyOf = (attachmentId = randomUUID(), tenantId = TEST_TENANT_ID): AttachmentContentKey => ({ tenantId, attachmentId });
const PNG = 'image/png';

/** What every adapter of `AttachmentStore` does (ADR-0049 §1: GridFS and S3 pass the same tests), run against each one. */
export function attachmentStoreContract(make: () => Promise<AttachmentStore> | AttachmentStore): void {
  describe('the AttachmentStore contract', () => {
    it('keeps the bytes it is given and answers their size and SHA-256', async () => {
      const store = await make();
      const bytes = randomBytes(300 * 1024 + 7); // several chunks of any store, and an odd tail
      const key = keyOf();
      const stored = await store.put(key, chunksOf(bytes), { contentType: PNG });
      expect(stored).toEqual({ size: bytes.length, sha256: sha256(bytes) });
      const opened = await store.open(key);
      expect(opened.isSome()).toBe(true);
      expect((await readAll(opened.unwrap())).equals(bytes)).toBe(true);
    });

    it('keeps an empty content', async () => {
      const store = await make();
      const key = keyOf();
      expect(await store.put(key, chunksOf(new Uint8Array(0)), { contentType: 'text/plain' })).toEqual({ size: 0, sha256: sha256(new Uint8Array(0)) });
      expect((await readAll((await store.open(key)).unwrap())).length).toBe(0);
    });

    it('answers None for a key it never stored', async () => {
      const store = await make();
      expect((await store.open(keyOf())).isNone()).toBe(true);
    });

    it('never hands the content of one organization to another (ADR-0030)', async () => {
      const store = await make();
      const attachmentId = randomUUID();
      await store.put(keyOf(attachmentId), chunksOf(Buffer.from('ours')), { contentType: 'text/plain' });
      expect((await store.open(keyOf(attachmentId, OTHER_TENANT_ID))).isNone()).toBe(true);
      await store.delete(keyOf(attachmentId, OTHER_TENANT_ID));
      expect((await readAll((await store.open(keyOf(attachmentId))).unwrap())).toString()).toBe('ours');
    });

    it('replaces the content of a key written again (an upload retried)', async () => {
      const store = await make();
      const key = keyOf();
      await store.put(key, chunksOf(Buffer.from('first')), { contentType: 'text/plain' });
      await store.put(key, chunksOf(Buffer.from('second')), { contentType: 'text/plain' });
      expect((await readAll((await store.open(key)).unwrap())).toString()).toBe('second');
    });

    it('deletes, and deleting what is not there is fine', async () => {
      const store = await make();
      const key = keyOf();
      await store.put(key, chunksOf(Buffer.from('bye')), { contentType: 'text/plain' });
      await store.delete(key);
      expect((await store.open(key)).isNone()).toBe(true);
      await expect(store.delete(key)).resolves.toBeUndefined();
      await expect(store.delete(keyOf())).resolves.toBeUndefined();
    });
  });
}
