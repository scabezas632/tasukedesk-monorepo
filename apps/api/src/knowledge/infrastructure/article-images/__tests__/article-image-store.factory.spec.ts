import { describe, expect, it } from 'vitest';
import { parseStoreEnv } from '../../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { articleImageStoreOf } from '../article-image-store.factory.js';
import { FallbackArticleImageStore } from '../fallback-article-image.store.js';
import { GridFsArticleImageStore } from '../gridfs-article-image.store.js';
import { S3ArticleImageStore } from '../s3-article-image.store.js';

const S3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'tasuke-files', ATTACHMENT_S3_REGION: 'eu-west-1' };
/** Building a store opens nothing. */
const storeOf = (env: NodeJS.ProcessEnv) => articleImageStoreOf(parseStoreEnv(env), {} as TenantModels);

describe('the store of the images of the articles (ADR-0170 §1, ADR-0072 §4)', () => {
  it('is the one the installation keeps its files in, and both during a change of store', () => {
    expect(storeOf({})).toBeInstanceOf(GridFsArticleImageStore);
    expect(storeOf(S3)).toBeInstanceOf(S3ArticleImageStore);
    expect(storeOf({ ...S3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' })).toBeInstanceOf(FallbackArticleImageStore);
  });
});
