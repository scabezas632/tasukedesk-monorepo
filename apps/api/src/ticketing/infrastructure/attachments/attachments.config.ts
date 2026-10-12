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

/** Where the bytes of the attachments live (ADR-0049 §1, P10). */
export interface AttachmentsConfig {
  /** `ATTACHMENT_STORE`: `gridfs` (default, the organization's database) or `s3`. */
  readonly store: 'gridfs' | 's3';
  readonly s3?: S3AttachmentsConfig;
}

export const DEFAULT_ATTACHMENTS_CONFIG: AttachmentsConfig = { store: 'gridfs' };

const read = (env: NodeJS.ProcessEnv, variable: string): string => env[variable]?.trim() ?? '';

function s3Of(env: NodeJS.ProcessEnv): S3AttachmentsConfig {
  const bucket = read(env, 'ATTACHMENT_S3_BUCKET');
  const region = read(env, 'ATTACHMENT_S3_REGION');
  const missing = [...(bucket === '' ? ['ATTACHMENT_S3_BUCKET'] : []), ...(region === '' ? ['ATTACHMENT_S3_REGION'] : [])];
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new InvalidEnvironmentError(['ATTACHMENT_S3_BUCKET']);
  if (!/^[a-z]{2}(-[a-z0-9]+)+-\d$/.test(region)) throw new InvalidEnvironmentError(['ATTACHMENT_S3_REGION']);
  const rawPrefix = env['ATTACHMENT_S3_PREFIX'] === undefined ? 'attachments' : read(env, 'ATTACHMENT_S3_PREFIX');
  const prefix = rawPrefix.replace(/^\/+|\/+$/g, '');
  if (prefix.length > 200 || !/^[A-Za-z0-9!_.*'()/-]*$/.test(prefix) || prefix.split('/').some((segment) => segment === '' && prefix !== '')) throw new InvalidEnvironmentError(['ATTACHMENT_S3_PREFIX']);
  const kmsKeyId = read(env, 'ATTACHMENT_S3_KMS_KEY_ID');
  const endpoint = read(env, 'ATTACHMENT_S3_ENDPOINT');
  if (endpoint !== '' && !/^https?:\/\/[^\s/?#]+\/?$/.test(endpoint)) throw new InvalidEnvironmentError(['ATTACHMENT_S3_ENDPOINT']);
  return { bucket, region, prefix, ...(kmsKeyId === '' ? {} : { kmsKeyId }), ...(endpoint === '' ? {} : { endpoint }) };
}

export function parseAttachmentsEnv(env: NodeJS.ProcessEnv): AttachmentsConfig {
  const store = read(env, 'ATTACHMENT_STORE').toLowerCase() || 'gridfs';
  if (store !== 'gridfs' && store !== 's3') throw new InvalidEnvironmentError(['ATTACHMENT_STORE']);
  return store === 's3' ? { store, s3: s3Of(env) } : { store };
}

export const attachmentsConfig = registerAs('attachments', (): AttachmentsConfig => parseAttachmentsEnv(process.env));
