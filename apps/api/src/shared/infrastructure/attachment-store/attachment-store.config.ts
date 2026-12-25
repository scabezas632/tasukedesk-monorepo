import { S3Client } from '@aws-sdk/client-s3';
import type { S3ClientConfig } from '@aws-sdk/client-s3';
import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';

/** The S3 settings of `ATTACHMENT_STORE=s3` (P10). Credentials are never configured here: the default chain of the SDK finds them (IRSA on EKS). */
export interface S3AttachmentsConfig {
  /** `ATTACHMENT_S3_BUCKET` (required). */
  readonly bucket: string;
  /** `ATTACHMENT_S3_REGION` (required). */
  readonly region: string;
  /** `ATTACHMENT_S3_PREFIX`: the folder of this installation in the bucket (default `attachments`); the IAM role reaches `<prefix>/*` only. */
  readonly prefix: string;
  /** `ATTACHMENT_S3_KMS_KEY_ID`: SSE-KMS with this key; unset, SSE-S3. */
  readonly kmsKeyId?: string;
  /** `ATTACHMENT_S3_ENDPOINT`: an S3-compatible store (MinIO and the like), addressed path-style; unset, AWS itself. */
  readonly endpoint?: string;
}

/** One store of the files: GridFS, or S3 with its settings. */
export type AttachmentStoreConfig = { readonly store: 'gridfs' } | { readonly store: 's3'; readonly s3: S3AttachmentsConfig };

/**
 * Which store keeps the files of this installation (ADR-0049 §1, ADR-0072 §4). The variables are named after the attachments, the first files there were; every context that keeps files
 * (attachments, avatars, logos, the images of the academy) keeps them in this store, each in a space of its own.
 */
export interface StoreSelection {
  /** `ATTACHMENT_STORE`: `gridfs` (default, the organization's database) or `s3`. */
  readonly store: 'gridfs' | 's3';
  readonly s3?: S3AttachmentsConfig;
  /**
   * `ATTACHMENT_STORE_PREVIOUS` and `ATTACHMENT_PREVIOUS_S3_*` (ADR-0072 §4): the store the files are moving away from, during a change of store. New
   * content goes to the current store only; what it does not have yet is read from this one. Unset, no transition. Never the current store itself.
   */
  readonly previous?: AttachmentStoreConfig;
}

/** A variable without the spaces around it; empty when it is unset. */
export const readVariable = (env: NodeJS.ProcessEnv, variable: string): string => env[variable]?.trim() ?? '';

/** The S3 settings under `<variables>_BUCKET`, `_REGION`, `_PREFIX`, `_KMS_KEY_ID` and `_ENDPOINT`: the same shape and rules for every store there is. */
export function s3Of(env: NodeJS.ProcessEnv, variables: 'ATTACHMENT_S3' | 'ATTACHMENT_PREVIOUS_S3' | 'ARTICLE_VIDEO_S3', defaultPrefix = 'attachments'): S3AttachmentsConfig {
  const name = (suffix: string): string => `${variables}_${suffix}`;
  const bucket = readVariable(env, name('BUCKET'));
  const region = readVariable(env, name('REGION'));
  const missing = [...(bucket === '' ? [name('BUCKET')] : []), ...(region === '' ? [name('REGION')] : [])];
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new InvalidEnvironmentError([name('BUCKET')]);
  if (!/^[a-z]{2}(-[a-z0-9]+)+-\d$/.test(region)) throw new InvalidEnvironmentError([name('REGION')]);
  const rawPrefix = env[name('PREFIX')] === undefined ? defaultPrefix : readVariable(env, name('PREFIX'));
  const prefix = rawPrefix.replace(/^\/+|\/+$/g, '');
  if (prefix.length > 200 || !/^[A-Za-z0-9!_.*'()/-]*$/.test(prefix) || prefix.split('/').some((segment) => segment === '' && prefix !== '')) throw new InvalidEnvironmentError([name('PREFIX')]);
  const kmsKeyId = readVariable(env, name('KMS_KEY_ID'));
  const endpoint = readVariable(env, name('ENDPOINT'));
  if (endpoint !== '' && !/^https?:\/\/[^\s/?#]+\/?$/.test(endpoint)) throw new InvalidEnvironmentError([name('ENDPOINT')]);
  return { bucket, region, prefix, ...(kmsKeyId === '' ? {} : { kmsKeyId }), ...(endpoint === '' ? {} : { endpoint }) };
}

const endpointOf = (s3: S3AttachmentsConfig): string => (s3.endpoint ?? '').replace(/\/+$/, '').toLowerCase();

/**
 * Whether two configurations reach the same objects: GridFS is one store per installation; two S3 stores are the same when the bucket, the prefix and the
 * endpoint are. The region is left out on purpose: a bucket name is unique within an endpoint, so another region only misnames the same bucket.
 */
function sameStore(current: AttachmentStoreConfig, previous: AttachmentStoreConfig): boolean {
  if (current.store === 'gridfs' || previous.store === 'gridfs') return current.store === previous.store;
  return current.s3.bucket === previous.s3.bucket && current.s3.prefix === previous.s3.prefix && endpointOf(current.s3) === endpointOf(previous.s3);
}

function previousOf(env: NodeJS.ProcessEnv, current: AttachmentStoreConfig): AttachmentStoreConfig | undefined {
  const store = readVariable(env, 'ATTACHMENT_STORE_PREVIOUS').toLowerCase();
  if (store === '') return undefined;
  if (store !== 'gridfs' && store !== 's3') throw new InvalidEnvironmentError(['ATTACHMENT_STORE_PREVIOUS']);
  const previous: AttachmentStoreConfig = store === 's3' ? { store, s3: s3Of(env, 'ATTACHMENT_PREVIOUS_S3') } : { store };
  if (sameStore(current, previous)) throw new InvalidEnvironmentError(['ATTACHMENT_STORE_PREVIOUS']);
  return previous;
}

/** Reads the store, its S3 settings and the previous store, in that order: the first wrong variable fails the boot, by its name only. */
export function parseStoreEnv(env: NodeJS.ProcessEnv): StoreSelection {
  const store = readVariable(env, 'ATTACHMENT_STORE').toLowerCase() || 'gridfs';
  if (store !== 'gridfs' && store !== 's3') throw new InvalidEnvironmentError(['ATTACHMENT_STORE']);
  const current: AttachmentStoreConfig = store === 's3' ? { store, s3: s3Of(env, 'ATTACHMENT_S3') } : { store };
  const previous = previousOf(env, current);
  return { ...current, ...(previous === undefined ? {} : { previous }) };
}

/** The current store of the configuration, as a discriminated value (`s3` always carries its settings once parsed). */
export function currentStoreConfigOf(config: StoreSelection): AttachmentStoreConfig {
  return config.store === 's3' && config.s3 !== undefined ? { store: 's3', s3: config.s3 } : { store: 'gridfs' };
}

/** The client of an S3 store, with the default credential chain of the SDK (IRSA on EKS, no static keys). An S3-compatible endpoint is addressed path-style. */
export const s3ClientOf = (s3: S3AttachmentsConfig, settings: Pick<S3ClientConfig, 'requestChecksumCalculation'> = {}): S3Client =>
  new S3Client({ region: s3.region, ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint, forcePathStyle: true }), ...settings });

/** The host (and port) of an S3-compatible endpoint, without its scheme or any credentials it embeds. */
function endpointHostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host.toLowerCase();
  } catch {
    return endpoint.replace(/^[a-z]+:\/\//i, '').replace(/^[^@/]*@/, '').replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * Which objects a store reaches, as a stable name: `gridfs`, or `s3:<endpoint>/<bucket>/<prefix>` (`aws` for AWS itself). The same parts that tell two stores
 * apart in the configuration (the region is not one); never a credential. What the checkpoints of `attachments copy-store` are keyed by.
 */
export function attachmentStoreIdentity(config: AttachmentStoreConfig): string {
  if (config.store === 'gridfs') return 'gridfs';
  const { endpoint, bucket, prefix } = config.s3;
  return `s3:${endpoint === undefined ? 'aws' : endpointHostOf(endpoint)}/${bucket}/${prefix}`;
}

/** The store alone, for a context that has nothing to do with the limits of the attachments. */
export const attachmentStoreConfig = registerAs('attachmentStore', (): StoreSelection => parseStoreEnv(process.env));
