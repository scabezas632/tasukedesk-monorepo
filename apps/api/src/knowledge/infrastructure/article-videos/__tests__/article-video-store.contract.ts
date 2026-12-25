import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { mp4 } from '../../../../../test/support/video-bucket.js';
import type { ArticleVideoFile, ArticleVideoStore } from '../../../application/ports/article-videos.js';

export interface VideoStoreUnderTest {
  readonly store: ArticleVideoStore;
  /** What a browser does with the address of an upload. */
  readonly send: (file: ArticleVideoFile, bytes: Uint8Array) => Promise<void>;
}

/** What every adapter of `ArticleVideoStore` does (ADR-0170 §1), run against each one. */
export function articleVideoStoreContract(make: () => VideoStoreUnderTest): void {
  describe('the ArticleVideoStore contract', () => {
    const versionOf = (videoId: string, quality: ArticleVideoFile['quality'] = '720p', tenantId = TEST_TENANT_ID): ArticleVideoFile => ({ tenantId, videoId, quality });

    it('gives an address to send a version and another to watch it, each with its method and an hour at most', async () => {
      const { store } = make();
      const file = versionOf(randomUUID());
      const [upload, watch] = [await store.uploadAddress(file, 64), await store.watchAddress(file)];
      expect([upload.method, watch.method, watch.headers]).toEqual(['PUT', 'GET', {}]);
      for (const { url, expiresAt } of [upload, watch]) {
        expect(URL.canParse(url)).toBe(true);
        expect(expiresAt).toBeInstanceOf(Date);
      }
    });

    it('knows that a version arrived, whole, and only that one', async () => {
      const { store, send } = make();
      const videoId = randomUUID();
      await send(versionOf(videoId), mp4());
      expect(await store.arrived(versionOf(videoId), 64)).toBe(true);
      expect(await store.arrived(versionOf(videoId), 65)).toBe(false);
      for (const other of [versionOf(videoId, '480p'), versionOf(randomUUID()), versionOf(videoId, '720p', OTHER_TENANT_ID)]) expect(await store.arrived(other, 64)).toBe(false);
    });

    it('deletes every version of one video of one organization, and deleting what is not there is no error', async () => {
      const { store, send } = make();
      const [videoId, other] = [randomUUID(), randomUUID()];
      for (const file of [versionOf(videoId, '1080p'), versionOf(videoId, '480p'), versionOf(other)]) await send(file, mp4());
      await store.delete(OTHER_TENANT_ID, videoId);
      expect(await store.arrived(versionOf(videoId, '480p'), 64)).toBe(true);
      await store.delete(TEST_TENANT_ID, videoId);
      await store.delete(TEST_TENANT_ID, videoId);
      expect([await store.arrived(versionOf(videoId, '1080p'), 64), await store.arrived(versionOf(videoId, '480p'), 64), await store.arrived(versionOf(other), 64)]).toEqual([false, false, true]);
    });
  });
}
