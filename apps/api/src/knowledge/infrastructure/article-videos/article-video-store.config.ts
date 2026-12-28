import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { readVariable, s3ClientOf, s3Of } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { S3AttachmentsConfig } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { ArticleVideoStore } from '../../application/ports/article-videos.js';
import { S3ArticleVideoStore } from './s3-article-video.store.js';

/**
 * Where the videos of the academy are kept (ADR-0170 §1): `ARTICLE_VIDEO_STORE`, `s3` for now, with its settings under `ARTICLE_VIDEO_S3_*`. Apart from the store of every other file: it
 * may be the same bucket in a folder of its own (`videos` by default). Unset, the installation keeps no videos.
 */
export interface ArticleVideoStoreConfig {
  readonly s3?: S3AttachmentsConfig;
}

export function parseArticleVideoStoreEnv(env: NodeJS.ProcessEnv): ArticleVideoStoreConfig {
  const store = readVariable(env, 'ARTICLE_VIDEO_STORE').toLowerCase();
  if (store === '') return {};
  if (store !== 's3') throw new InvalidEnvironmentError(['ARTICLE_VIDEO_STORE']);
  return { s3: s3Of(env, 'ARTICLE_VIDEO_S3', 'videos') };
}

/** From where a browser takes the videos, for the policy of the page that shows them: that of the addresses the store signs. `undefined` when there is no store. */
export function articleVideoOriginOf({ s3 }: ArticleVideoStoreConfig): string | undefined {
  if (s3 === undefined) return undefined;
  const { bucket, region, endpoint } = s3;
  if (endpoint !== undefined) return new URL(endpoint).origin;
  const host = `s3.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`;
  return `https://${bucket.includes('.') ? '' : `${bucket}.`}${host}`; // the certificate of S3 does not cover a bucket with a dot, which goes in the path
}

export const articleVideoStoreConfig = registerAs('articleVideoStore', (): ArticleVideoStoreConfig => parseArticleVideoStoreEnv(process.env));

export function articleVideoStoreOf({ s3 }: ArticleVideoStoreConfig, clock: Clock): Option<ArticleVideoStore> {
  if (s3 === undefined) return None;
  const { bucket, prefix, kmsKeyId } = s3;
  return Some(new S3ArticleVideoStore(s3ClientOf(s3, { requestChecksumCalculation: 'WHEN_REQUIRED' }), { bucket, prefix, ...(kmsKeyId === undefined ? {} : { kmsKeyId }) }, clock));
}
