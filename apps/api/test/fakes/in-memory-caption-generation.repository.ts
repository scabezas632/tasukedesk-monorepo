import type { CaptionGeneration, CaptionGenerationEnd } from '../../src/knowledge/domain/caption-generation.js';
import type { CaptionGenerationRepository } from '../../src/knowledge/domain/caption-generation.repository.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';
import type { InMemoryArticleVideoRepository } from './in-memory-article-file.repository.js';

/** Same contract as the Mongo repository: a generation lives in the row of its video, and goes with it. */
export class InMemoryCaptionGenerationRepository implements CaptionGenerationRepository {
  private readonly rows = new TenantRows<CaptionGeneration>();

  constructor(private readonly videos: InMemoryArticleVideoRepository) {}

  async find(productId: string, videoId: string): Promise<Option<CaptionGeneration>> {
    const row = (await this.videos.find(productId, videoId)).isSome() ? this.rows.get(canonicalUuid(videoId) ?? '') : undefined;
    return row === undefined ? None : Some(row);
  }

  async put(generation: CaptionGeneration): Promise<boolean> {
    if ((await this.videos.find(generation.productId, generation.videoId)).isNone()) return false;
    this.rows.set(generation.videoId, generation);
    return true;
  }

  async end({ id, productId, videoId }: Pick<CaptionGeneration, 'id' | 'productId' | 'videoId'>, state: CaptionGenerationEnd): Promise<boolean> {
    const found = await this.find(productId, videoId);
    if (found.isNone() || found.unwrap().id !== id || found.unwrap().state.status !== 'WRITING') return false;
    this.rows.set(videoId, { ...found.unwrap(), state });
    return true;
  }

  async remove(productId: string, videoId: string): Promise<void> {
    if ((await this.find(productId, videoId)).isSome()) this.rows.delete(canonicalUuid(videoId) ?? '');
  }
}
