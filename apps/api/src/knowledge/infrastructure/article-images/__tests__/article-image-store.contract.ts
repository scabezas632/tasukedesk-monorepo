import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ArticleImageStore } from '../../../application/ports/article-images.js';
import { bytesOf } from '../article-image-bytes.js';

/** The start of a WebP and some more: the stores never look inside. */
export const webp = (seed: number, length = 7): Uint8Array => Uint8Array.from({ length }, (_, i) => [0x52, 0x49, 0x46, 0x46][i] ?? (seed + i) % 256);

/** What every adapter of `ArticleImageStore` does (ADR-0170 §1), run against each one. */
export function articleImageStoreContract(make: () => Promise<ArticleImageStore> | ArticleImageStore): void {
  describe('the ArticleImageStore contract', () => {
    it('answers the bytes kept under an id and how many they are, any letter case of it', async () => {
      const store = await make();
      const id = randomUUID();
      const large = webp(3, 700_000); // more than one chunk of GridFS
      await store.put(TEST_TENANT_ID, id, large);
      const opened = (await store.open(TEST_TENANT_ID, id.toUpperCase())).unwrap();
      expect(opened.size).toBe(large.length);
      expect(Buffer.from(await bytesOf(opened.content)).equals(Buffer.from(large))).toBe(true);
    });

    it('replaces what an id held', async () => {
      const store = await make();
      const id = randomUUID();
      await store.put(TEST_TENANT_ID, id, webp(1));
      await store.put(TEST_TENANT_ID, id, webp(2, 9));
      const opened = (await store.open(TEST_TENANT_ID, id)).unwrap();
      expect([opened.size, [...(await bytesOf(opened.content))]]).toEqual([9, [...webp(2, 9)]]);
    });

    it('has nothing for another organization, an unknown id nor a value that is not an id', async () => {
      const store = await make();
      const id = randomUUID();
      await store.put(TEST_TENANT_ID, id, webp(1));
      expect((await store.open(OTHER_TENANT_ID, id)).isNone()).toBe(true);
      expect((await store.open(TEST_TENANT_ID, randomUUID())).isNone()).toBe(true);
      expect((await store.open(TEST_TENANT_ID, '../widget-logos/x')).isNone()).toBe(true);
    });

    it('deletes one image of one organization, and deleting what is not there is no error', async () => {
      const store = await make();
      const [id, other] = [randomUUID(), randomUUID()];
      await store.put(TEST_TENANT_ID, id, webp(1));
      await store.put(TEST_TENANT_ID, other, webp(1));
      await store.delete(OTHER_TENANT_ID, id);
      expect((await store.open(TEST_TENANT_ID, id)).isSome()).toBe(true);
      await store.delete(TEST_TENANT_ID, id);
      await store.delete(TEST_TENANT_ID, id);
      await store.delete(TEST_TENANT_ID, 'not-an-id');
      expect((await store.open(TEST_TENANT_ID, id)).isNone()).toBe(true);
      expect((await store.open(TEST_TENANT_ID, other)).isSome()).toBe(true);
    });
  });
}
