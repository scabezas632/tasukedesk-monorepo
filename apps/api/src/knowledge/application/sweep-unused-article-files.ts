import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ArticleFile, ArticleFileKind } from '../domain/article-file.js';
import type { ArticleFileRepository } from '../domain/article-file.repository.js';
import type { ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import { uploadedImageOf } from '../domain/course-image.js';
import type { CourseRepository } from '../domain/course.repository.js';

/** The scheduler task that deletes the files of a kind no article names (ADR-0170 §1). Its payload is empty: it works on the tenant it runs in. */
export const SWEEP_UNUSED_FILES_TASKS = { image: 'knowledge.sweep-unused-images', video: 'knowledge.sweep-unused-videos', captions: 'knowledge.sweep-unused-captions' } as const satisfies Record<ArticleFileKind, string>;

/** How long a file nobody names is kept: enough to go back to a draft left half written, or to put back an image that was dropped. */
export const UNUSED_FILE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
export const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** How many files one run looks at before it lets another task run. */
export const SWEEP_BATCH = 100;

/** One sweep of a kind per tenant at a time (dedupe key), the first one due when the file uploaded at `at` may be unused. */
export const sweepUnusedFilesTaskOf = (kind: ArticleFileKind, at: Date): ScheduleTask => ({
  type: SWEEP_UNUSED_FILES_TASKS[kind],
  payload: {},
  runAt: new Date(at.getTime() + UNUSED_FILE_GRACE_MS),
  dedupeKey: SWEEP_UNUSED_FILES_TASKS[kind],
});

/** What the store of a kind of file deletes: everything it has of one. */
export interface ArticleFileBytes {
  delete(tenantId: TenantId, id: string): Promise<void>;
}

/** The store of what has nothing but its row: the subtitles (ADR-0179 §5). */
export const NO_BYTES: ArticleFileBytes = { delete: () => Promise.resolve() };

/** How the log calls the files of a kind. */
const FILES_OF = { image: 'images', video: 'videos', captions: 'captions' } as const satisfies Record<ArticleFileKind, string>;

/**
 * ADR-0170 §1: deletes the files of a kind that no draft, no published article, no kept version and no course (ADR-0182 §2) has named for a week, in the tenant of the run. One that is still named is marked as used
 * now, so the next runs look at others. One that is not is marked as being deleted, unless a save took it meanwhile, and only then loses its bytes and its row, in that order: one the store
 * fails to delete keeps the mark, no article takes it, and the next run, a day later, tries again. It stops none of the others.
 */
export class SweepUnusedArticleFiles {
  constructor(
    private readonly deps: {
      readonly kind: ArticleFileKind;
      readonly files: ArticleFileRepository<ArticleFile>;
      readonly articles: Pick<ArticleRepository, 'filesNamed'>;
      readonly versions: Pick<ArticleVersionRepository, 'filesNamed'>;
      readonly courses: Pick<CourseRepository, 'listByProduct'>;
      /** Not there while the installation keeps no files of the kind: nothing is deleted, and the rows wait for it. */
      readonly store: ArticleFileBytes | undefined;
      readonly clock: Clock;
      readonly logger: AppLogger;
    },
  ) {}

  get kind(): ArticleFileKind {
    return this.deps.kind;
  }

  async execute(tenantId: TenantId): Promise<TaskOutcome> {
    const { kind, files, store, clock, logger } = this.deps;
    const now = clock.now();
    const tomorrow = new Date(now.getTime() + SWEEP_INTERVAL_MS);
    if (store === undefined) return TaskOutcome.rescheduled(tomorrow);
    const unfinished = await files.removed(SWEEP_BATCH);
    let [deleted, failed] = [0, 0];
    const erase = async (file: ArticleFile): Promise<void> => {
      if (await this.erase(store, tenantId, file)) deleted += 1;
      else failed += 1;
    };
    for (const file of unfinished) await erase(file);
    const candidates = await files.unusedSince(new Date(now.getTime() - UNUSED_FILE_GRACE_MS), SWEEP_BATCH);
    for (const [productId, ofProduct] of Map.groupBy(candidates, (file) => file.productId)) {
      const named = await this.namedOf(productId, ofProduct);
      if (named.size > 0) await files.use(productId, [...named], now);
      for (const file of ofProduct) {
        if (!named.has(file.id) && (await files.markRemoved(file, now))) await erase(file);
      }
    }
    const checked = unfinished.length + candidates.length;
    if (checked > 0) logger.info(`unused_article_${FILES_OF[kind]}_swept`, { checked, deleted });
    // Never "completed": an upload while this run ends would find this task still running and schedule nothing.
    const more = unfinished.length === SWEEP_BATCH || candidates.length === SWEEP_BATCH;
    return TaskOutcome.rescheduled(more && failed === 0 ? now : tomorrow);
  }

  private async namedOf(productId: string, files: readonly ArticleFile[]): Promise<ReadonlySet<string>> {
    const { kind, articles, versions } = this.deps;
    const ids = files.map((file) => file.id);
    return new Set([...(await articles.filesNamed(productId, kind, ids)), ...(await versions.filesNamed(productId, kind, ids)), ...(kind === 'image' ? await this.shownByCourses(productId, ids) : [])]);
  }

  /** By a draft or an archived one too: it may come back. */
  private async shownByCourses(productId: string, ids: readonly string[]): Promise<readonly string[]> {
    const shown = new Set((await this.deps.courses.listByProduct(productId)).map(({ content }) => uploadedImageOf(content.image)));
    return ids.filter((id) => shown.has(id));
  }

  /** Whether it is gone. */
  private async erase(store: ArticleFileBytes, tenantId: TenantId, { id, productId }: ArticleFile): Promise<boolean> {
    try {
      await store.delete(tenantId, id);
    } catch {
      this.deps.logger.warn(`article_${this.kind}_delete_failed`, { productId, [`${this.kind}Id`]: id });
      return false;
    }
    await this.deps.files.delete(id);
    return true;
  }
}
