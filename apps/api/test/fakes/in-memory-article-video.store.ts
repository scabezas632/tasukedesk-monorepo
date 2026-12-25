import type { ArticleVideoFile, ArticleVideoStore, TemporaryAddress } from '../../src/knowledge/application/ports/article-videos.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { FakeClock } from './fake-clock.js';

const keyOf = ({ tenantId, videoId, quality }: ArticleVideoFile): string => `${tenantId}/${videoId}/${quality}`;

/**
 * The files of the videos in memory. Its addresses lead nowhere: `arrive` is what a browser does with the one of an upload. `failDeletes` makes `delete` throw, as a service that is down would.
 */
export class InMemoryArticleVideoStore implements ArticleVideoStore {
  private readonly files = new Map<string, number>();
  failDeletes = false;

  constructor(private readonly clock = new FakeClock()) {}

  uploadAddress(file: ArticleVideoFile, size: number): Promise<TemporaryAddress> {
    return Promise.resolve({ method: 'PUT', url: `https://videos.example.test/${keyOf(file)}?send=${size}`, headers: { 'content-type': 'video/mp4' }, expiresAt: this.expiresAt() });
  }

  watchAddress(file: ArticleVideoFile): Promise<TemporaryAddress> {
    return Promise.resolve({ method: 'GET', url: `https://videos.example.test/${keyOf(file)}?watch`, headers: {}, expiresAt: this.expiresAt() });
  }

  arrived(file: ArticleVideoFile, size: number): Promise<boolean> {
    return Promise.resolve(this.files.get(keyOf(file)) === size);
  }

  delete(tenantId: TenantId, videoId: string): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('article video store unavailable'));
    for (const key of this.keys()) if (key.startsWith(`${tenantId}/${videoId}/`)) this.files.delete(key);
    return Promise.resolve();
  }

  arrive(file: ArticleVideoFile, size: number): void {
    this.files.set(keyOf(file), size);
  }

  /** `tenant/video/quality` of every file kept, sorted. */
  keys(): string[] {
    return [...this.files.keys()].sort();
  }

  private expiresAt(): Date {
    return new Date(this.clock.now().getTime() + 60 * 60 * 1000);
  }
}
