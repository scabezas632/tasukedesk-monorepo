import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { currentStoreConfigOf, parseStoreEnv, s3ClientOf } from '../attachment-store.config.js';

const S3 = { ATTACHMENT_STORE: 's3', ATTACHMENT_S3_BUCKET: 'tasuke-files', ATTACHMENT_S3_REGION: 'eu-west-1' };
const refused = (env: NodeJS.ProcessEnv): string => {
  try {
    parseStoreEnv(env);
  } catch (error) {
    if (error instanceof InvalidEnvironmentError) return error.message;
    throw error;
  }
  throw new Error('The environment was accepted');
};

/** The rules of each variable are pinned by the specs of the attachments, which read the same parser; here, what a context without attachments relies on. */
describe('the store configuration every context reads (ADR-0072 §4)', () => {
  it('is the store alone: GridFS without variables, and no limit of the attachments', () => {
    expect(parseStoreEnv({})).toEqual({ store: 'gridfs' });
    expect(parseStoreEnv({ ATTACHMENT_MAX_FILE_BYTES: 'not a number' })).toEqual({ store: 'gridfs' });
  });

  it('names the current store and, during a change of store, the previous one', () => {
    const config = parseStoreEnv({ ...S3, ATTACHMENT_STORE_PREVIOUS: 'gridfs' });
    expect(currentStoreConfigOf(config)).toEqual({ store: 's3', s3: { bucket: 'tasuke-files', region: 'eu-west-1', prefix: 'attachments' } });
    expect(config.previous).toEqual({ store: 'gridfs' });
  });

  it('fails the boot by the name of the first wrong variable, never its value', () => {
    expect(refused({ ATTACHMENT_STORE: 'floppy' })).toContain('ATTACHMENT_STORE');
    expect(refused({ ATTACHMENT_STORE: 'floppy' })).not.toContain('floppy');
    expect(refused({ ...S3, ATTACHMENT_S3_BUCKET: '', ATTACHMENT_STORE_PREVIOUS: 'floppy' })).toContain('ATTACHMENT_S3_BUCKET');
    expect(refused({ ATTACHMENT_STORE_PREVIOUS: 'gridfs' })).toContain('ATTACHMENT_STORE_PREVIOUS');
  });

  it('addresses an S3-compatible endpoint path-style, and AWS its own way', async () => {
    const s3 = { bucket: 'b', region: 'eu-west-1', prefix: 'p' };
    expect(s3ClientOf({ ...s3, endpoint: 'http://minio.local:9000' }).config.forcePathStyle).toBe(true);
    expect(s3ClientOf(s3).config.forcePathStyle).toBeFalsy();
    expect(await s3ClientOf(s3).config.region()).toBe('eu-west-1');
  });
});
