import type { StoreCopyRun, StoreCopyStep } from '../../../shared/infrastructure/attachment-store/store-copy-step.js';
import { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { ArticleImageStore } from '../../application/ports/article-images.js';
import type { ArticleImage } from '../../domain/article-image.js';
import { ArticleImageSchema } from '../persistence/article-image.schema.js';
import type { ArticleImageDoc } from '../persistence/article-image.schema.js';
import { MongoArticleImageRepository } from '../persistence/mongo-article-image.repository.js';
import { bytesOf } from './article-image-bytes.js';
import { articleImageStoreAt } from './article-image-store.factory.js';

const BATCH = 100;

interface Counts {
  copied: number;
  present: number;
  missing: number;
  bytes: number;
}

/**
 * The images of the articles in `attachments copy-store [--verify]` (ADR-0170 §1, ADR-0072 §4). An image never changes once it is written, so one the current store holds whole, by its
 * size, is there; any other one is read from the previous store. There is no checkpoint: an image is small, and looking at each one again is what tells that none is missing.
 */
export const copyArticleImages: StoreCopyStep = async (run) => {
  const images = new MongoArticleImageRepository(new TenantScopedCollection(run.tenantModels.model<ArticleImageDoc>('ArticleImage', ArticleImageSchema), run.tenants));
  const stores = { previous: articleImageStoreAt(run.previous, run.tenantModels), current: articleImageStoreAt(run.current, run.tenantModels) };
  const total: Counts = { copied: 0, present: 0, missing: 0, bytes: 0 };
  for (const tenantId of run.organizations) {
    const counts = await run.tenants.run(tenantId, () => copyOrganization(run, tenantId, images, stores));
    run.line(`article_images_${run.verify ? 'verify' : 'copy'}_organization tenant=${tenantId} ${textOf(run, counts)}`);
    for (const key of ['copied', 'present', 'missing', 'bytes'] as const) total[key] += counts[key];
  }
  run.line(`article_images_${run.verify ? 'verify' : 'copy'}_finished organizations=${run.organizations.length} ${textOf(run, total)}`);
  return total.missing === 0;
};

const textOf = ({ verify }: StoreCopyRun, { copied, present, missing, bytes }: Counts): string =>
  `${verify ? `present=${present}` : `copied=${copied} alreadyPresent=${present}`} missing=${missing} bytes=${bytes}`;

async function copyOrganization(
  run: StoreCopyRun,
  tenantId: TenantId,
  images: MongoArticleImageRepository,
  stores: { readonly previous: ArticleImageStore; readonly current: ArticleImageStore },
): Promise<Counts> {
  const counts: Counts = { copied: 0, present: 0, missing: 0, bytes: 0 };
  const exists = async (image: ArticleImage): Promise<boolean> => (await images.find(image.productId, image.id)).isSome();
  let after: string | undefined;
  for (;;) {
    const batch = await images.after(after, BATCH);
    for (const image of batch) {
      if ((await wholeIn(stores.current, tenantId, image)) !== undefined) {
        counts.present += 1;
        if (run.verify) counts.bytes += image.size;
        continue;
      }
      const bytes = run.verify ? undefined : await wholeIn(stores.previous, tenantId, image);
      if (bytes !== undefined) await stores.current.put(tenantId, image.id, bytes);
      // Deleted meanwhile, by the sweep or with its product: nothing of it may stay in the current store, and nothing of it is missing.
      if (!(await exists(image))) {
        if (bytes !== undefined) await stores.current.delete(tenantId, image.id);
      } else if (bytes === undefined) {
        counts.missing += 1;
        run.line(`article_image_${run.verify ? 'verify' : 'copy'}_missing tenant=${tenantId} image=${image.id}`);
      } else {
        counts.copied += 1;
        counts.bytes += bytes.length;
      }
    }
    if (batch.length < BATCH) return counts;
    after = batch.at(-1)?.id;
  }
}

/** The bytes of the image in a store, read to the end; `undefined` when it does not have them all. */
async function wholeIn(store: ArticleImageStore, tenantId: TenantId, image: ArticleImage): Promise<Uint8Array | undefined> {
  const found = await store.open(tenantId, image.id);
  if (found.isNone()) return undefined;
  const bytes = await bytesOf(found.unwrap().content);
  return bytes.length === image.size ? bytes : undefined;
}
