import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { articleVideoOriginOf, articleVideoStoreOf, parseArticleVideoStoreEnv } from '../article-video-store.config.js';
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

  it.each([
    ['of AWS', {}],
    ['of AWS in China', { ARTICLE_VIDEO_S3_REGION: 'cn-north-1' }],
    ['with a dot in the name of the bucket', { ARTICLE_VIDEO_S3_BUCKET: 'videos.example.com' }],
    ['compatible with S3, at a port of its own', { ARTICLE_VIDEO_S3_ENDPOINT: 'https://files.example.test:9000/' }],
  ])('says from where a browser takes them, the same that a store %s signs', async (_, env) => {
    const [id, secret] = [process.env['AWS_ACCESS_KEY_ID'], process.env['AWS_SECRET_ACCESS_KEY']];
    Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test' });
    try {
      const config = parseArticleVideoStoreEnv({ ...S3, ...env });
      const { url } = await articleVideoStoreOf(config, new FakeClock()).unwrap().watchAddress({ tenantId: TEST_TENANT_ID, videoId: '00000000-0000-7000-8000-0000000000d1', quality: '720p' });
      expect(articleVideoOriginOf(config)).toBe(new URL(url).origin);
    } finally {
      Object.assign(process.env, { AWS_ACCESS_KEY_ID: id, AWS_SECRET_ACCESS_KEY: secret });
    }
  });

  it('says none while there is no store', () => {
    expect(articleVideoOriginOf({})).toBeUndefined();
  });

  it('fails the boot by the name of the wrong variable, never its value', () => {
    expect(refused({ ARTICLE_VIDEO_STORE: 'gridfs' })).toContain('ARTICLE_VIDEO_STORE');
    expect(refused({ ARTICLE_VIDEO_STORE: 'gridfs' })).not.toContain('gridfs');
    expect(refused({ ...S3, ARTICLE_VIDEO_S3_BUCKET: '' })).toContain('ARTICLE_VIDEO_S3_BUCKET');
    expect(refused({ ...S3, ARTICLE_VIDEO_S3_REGION: 'nowhere' })).toContain('ARTICLE_VIDEO_S3_REGION');
  });
});
