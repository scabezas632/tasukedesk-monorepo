import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ArticleImage } from '../domain/article-image.js';
import type { ArticleImageRepository } from '../domain/article-image.repository.js';
import type { ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import type { ArticleImageStore } from './ports/article-images.js';

/** The scheduler task that deletes the images no article names (ADR-0170 §1). Its payload is empty: it works on the tenant it runs in. */
export const SWEEP_UNUSED_IMAGES_TASK = 'knowledge.sweep-unused-images';

/** How long an image nobody names is kept: enough to go back to a draft left half written, or to put back an image that was dropped. */
export const UNUSED_IMAGE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
export const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** How many images one run looks at before it lets another task run. */
export const SWEEP_BATCH = 100;

/** One sweep per tenant at a time (dedupe key), the first one due when the image uploaded at `at` may be unused. */
export const sweepUnusedImagesTaskOf = (at: Date): ScheduleTask => ({ type: SWEEP_UNUSED_IMAGES_TASK, payload: {}, runAt: new Date(at.getTime() + UNUSED_IMAGE_GRACE_MS), dedupeKey: SWEEP_UNUSED_IMAGES_TASK });

/**
 * ADR-0170 §1: deletes the images that no draft, no published article and no kept version has named for a week, in the tenant of the run. One that is still named is marked as used now, so
 * the next runs look at others. One that is not is marked as being deleted, unless a save took it meanwhile, and only then loses its bytes and its row, in that order: one the store
 * fails to delete keeps the mark, no article takes it, and the next run, a day later, tries again. It stops none of the others.
 */
export class SweepUnusedArticleImages {
  constructor(
    private readonly deps: {
      readonly images: ArticleImageRepository;
      readonly articles: Pick<ArticleRepository, 'imagesNamed'>;
      readonly versions: Pick<ArticleVersionRepository, 'imagesNamed'>;
      readonly store: Pick<ArticleImageStore, 'delete'>;
      readonly clock: Clock;
      readonly logger: AppLogger;
    },
  ) {}

  async execute(tenantId: TenantId): Promise<TaskOutcome> {
    const { images, clock, logger } = this.deps;
    const now = clock.now();
    const unfinished = await images.removed(SWEEP_BATCH);
    let [deleted, failed] = [0, 0];
    const erase = async (image: ArticleImage): Promise<void> => {
      if (await this.erase(tenantId, image)) deleted += 1;
      else failed += 1;
    };
    for (const image of unfinished) await erase(image);
    const candidates = await images.unusedSince(new Date(now.getTime() - UNUSED_IMAGE_GRACE_MS), SWEEP_BATCH);
    for (const [productId, ofProduct] of Map.groupBy(candidates, (image) => image.productId)) {
      const named = await this.namedOf(productId, ofProduct);
      if (named.size > 0) await images.use(productId, [...named], now);
      for (const image of ofProduct) {
        if (!named.has(image.id) && (await images.markRemoved(image, now))) await erase(image);
      }
    }
    const checked = unfinished.length + candidates.length;
    if (checked > 0) logger.info('unused_article_images_swept', { checked, deleted });
    // Never "completed": an upload while this run ends would find this task still running and schedule nothing.
    const more = unfinished.length === SWEEP_BATCH || candidates.length === SWEEP_BATCH;
    return TaskOutcome.rescheduled(more && failed === 0 ? now : new Date(now.getTime() + SWEEP_INTERVAL_MS));
  }

  private async namedOf(productId: string, images: readonly ArticleImage[]): Promise<ReadonlySet<string>> {
    const ids = images.map((image) => image.id);
    return new Set([...(await this.deps.articles.imagesNamed(productId, ids)), ...(await this.deps.versions.imagesNamed(productId, ids))]);
  }

  /** Whether it is gone. */
  private async erase(tenantId: TenantId, image: ArticleImage): Promise<boolean> {
    try {
      await this.deps.store.delete(tenantId, image.id);
    } catch {
      this.deps.logger.warn('article_image_delete_failed', { productId: image.productId, imageId: image.id });
      return false;
    }
    await this.deps.images.delete(image.id);
    return true;
  }
}
