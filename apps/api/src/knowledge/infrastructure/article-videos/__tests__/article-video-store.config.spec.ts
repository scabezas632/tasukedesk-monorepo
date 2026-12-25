import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { articleVideoStoreOf, parseArticleVideoStoreEnv } from '../article-video-store.config.js';
import { S3ArticleVideoStore } from '../s3-article-video.store.js';

const S3 = { ARTICLE_VIDEO_STORE: 's3', ARTICLE_VIDEO_S3_BUCKET: 'tasuke-files', ARTICLE_VIDEO_S3_REGION: 'eu-west-1' };
const refused = (env: NodeJS.ProcessEnv): string => {
  try {
    parseArticleVideoStoreEnv(env);
  } catch (error) {
    if (error instanceof InvalidEnvironmentError) return error.message;
    throw error;
  }
  throw new Error('The environment was accepted');
};

describe('where the videos of the academy are kept (ADR-0170 §1)', () => {
  it('is nowhere until it is configured, whatever the attachments use', () => {
    expect(parseArticleVideoStoreEnv({ ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'tasuke-files', ATTACHMENT_S3_REGION: 'eu-west-1' })).toEqual({});
    expect(articleVideoStoreOf({}, new FakeClock()).isNone()).toBe(true);
  });

  it('is S3 with settings of its own, in a folder of its own by default', () => {
    expect(parseArticleVideoStoreEnv(S3)).toEqual({ s3: { bucket: 'tasuke-files', region: 'eu-west-1', prefix: 'videos' } });
    const own = { ...S3, ARTICLE_VIDEO_S3_PREFIX: 'academy/', ARTICLE_VIDEO_S3_KMS_KEY_ID: 'k1', ARTICLE_VIDEO_S3_ENDPOINT: 'https://files.example.test' };
    expect(parseArticleVideoStoreEnv(own)).toEqual({ s3: { bucket: 'tasuke-files', region: 'eu-west-1', prefix: 'academy', kmsKeyId: 'k1', endpoint: 'https://files.example.test' } });
    expect(articleVideoStoreOf(parseArticleVideoStoreEnv(S3), new FakeClock()).unwrap()).toBeInstanceOf(S3ArticleVideoStore);
  });

  it('fails the boot by the name of the wrong variable, never its value', () => {
    expect(refused({ ARTICLE_VIDEO_STORE: 'gridfs' })).toContain('ARTICLE_VIDEO_STORE');
    expect(refused({ ARTICLE_VIDEO_STORE: 'gridfs' })).not.toContain('gridfs');
    expect(refused({ ...S3, ARTICLE_VIDEO_S3_BUCKET: '' })).toContain('ARTICLE_VIDEO_S3_BUCKET');
    expect(refused({ ...S3, ARTICLE_VIDEO_S3_REGION: 'nowhere' })).toContain('ARTICLE_VIDEO_S3_REGION');
  });
});
