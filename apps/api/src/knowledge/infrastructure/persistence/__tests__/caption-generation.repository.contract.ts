import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ArticleVideoRepository } from '../../../domain/article-video.repository.js';
import type { ArticleVideo } from '../../../domain/article-video.js';
import type { CaptionGenerationRepository } from '../../../domain/caption-generation.repository.js';
import type { CaptionGeneration } from '../../../domain/caption-generation.js';
import { articleVideo } from './article-file.repository.contract.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const NOW = new Date('2026-12-29T12:00:00.000Z');

export interface CaptionGenerationStores {
  readonly videos: ArticleVideoRepository;
  readonly generations: CaptionGenerationRepository;
}

/** The suite every store of the subtitles being written must pass (ADR-0179 §7). */
export function captionGenerationRepositoryContract(make: () => Promise<CaptionGenerationStores>): void {
  let videos: ArticleVideoRepository;
  let generations: CaptionGenerationRepository;
  let video: ArticleVideo;
  beforeEach(async () => {
    ({ videos, generations } = await make());
    video = articleVideo();
    await videos.add(video);
  });
  const writing = (overrides: Partial<CaptionGeneration> = {}): CaptionGeneration => ({ id: randomUUID(), productId: video.productId, videoId: video.id, language: 'es', requestedAt: NOW, requestedBy: randomUUID(), state: { status: 'WRITING' }, ...overrides });
  const kept = async (): Promise<CaptionGeneration | undefined> => {
    const found = await generations.find(video.productId, video.id);
    return found.isNone() ? undefined : found.unwrap();
  };

  it('reads back the one of a video, in its product and its organization only', async () => {
    expect(await kept()).toBeUndefined();
    const one = writing();
    expect(await generations.put(one)).toBe(true);
    expect((await generations.find(video.productId.toUpperCase(), video.id.toUpperCase())).unwrap()).toEqual(one);
    for (const [productId, videoId] of [[OTHER_PRODUCT, video.id], [video.productId, randomUUID()], [video.productId, 'nada']] as const) expect((await generations.find(productId, videoId)).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => generations.find(video.productId, video.id))).isNone()).toBe(true);
    expect((await videos.find(video.productId, video.id)).unwrap()).toEqual(video);
  });

  it('keeps one for each video, the last', async () => {
    await generations.put(writing());
    const last = writing({ language: 'en', requestedBy: null });
    await generations.put(last);
    expect(await kept()).toEqual(last);
  });

  it('keeps none for a video that is not there, or is being deleted', async () => {
    expect(await generations.put(writing({ videoId: randomUUID() }))).toBe(false);
    expect(await inTenant(OTHER_TENANT_ID, () => generations.put(writing()))).toBe(false);
    await generations.put(writing());
    await videos.markRemoved(video, NOW);
    expect(await kept()).toBeUndefined();
    expect(await generations.put(writing())).toBe(false);
  });

  it.each([{ status: 'READY', captionsId: randomUUID() }, { status: 'FAILED', reason: 'NO_SPEECH' }] as const)('says how it ended once, and only of the one it still has: $status', async (state) => {
    const [before, one] = [writing(), writing()];
    await generations.put(before);
    await generations.put(one);
    expect(await generations.end(before, state)).toBe(false);
    expect(await inTenant(OTHER_TENANT_ID, () => generations.end(one, state))).toBe(false);
    expect(await generations.end(one, state)).toBe(true);
    expect(await kept()).toEqual({ ...one, state });
    expect(await generations.end(one, { status: 'FAILED', reason: 'FAILED' })).toBe(false);
    expect(await kept()).toEqual({ ...one, state });
  });

  it('removes it, as often as it is asked, and leaves the video', async () => {
    const one = writing();
    await generations.put(one);
    await inTenant(OTHER_TENANT_ID, () => generations.remove(video.productId, video.id));
    await generations.remove(OTHER_PRODUCT, video.id);
    await generations.remove(video.productId, 'nada');
    expect(await kept()).toEqual(one);
    for (const id of [video.id.toUpperCase(), video.id]) await generations.remove(video.productId, id);
    expect(await kept()).toBeUndefined();
    expect(await generations.end(one, { status: 'FAILED', reason: 'FAILED' })).toBe(false);
    expect((await videos.find(video.productId, video.id)).unwrap()).toEqual(video);
  });
}
