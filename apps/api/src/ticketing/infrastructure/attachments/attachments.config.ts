import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { AttachmentLimits } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../../domain/attachment.js';
import { EXTRA_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import type { ExtraAttachmentType } from '../../domain/attachment-type.js';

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

/** Where the bytes of the attachments live and how big they may be (ADR-0049 §1-3, P10). The limits are the installation's; a product cannot raise them. */
export interface AttachmentsConfig {
  /** `ATTACHMENT_STORE`: `gridfs` (default, the organization's database) or `s3`. */
  readonly store: 'gridfs' | 's3';
  readonly s3?: S3AttachmentsConfig;
  /** `ATTACHMENT_MAX_FILE_BYTES`, `ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_FILES_PER_MESSAGE`. */
  readonly limits: AttachmentLimitsConfig;
  /** `ATTACHMENT_EXTRA_TYPES`: types the installation adds to the allowlist, under its own responsibility (only `zip` exists). */
  readonly extraTypes: readonly ExtraAttachmentType[];
}

export const DEFAULT_ATTACHMENTS_CONFIG: AttachmentsConfig = { store: 'gridfs', limits: AttachmentLimits.DEFAULTS, extraTypes: [] };

const read = (env: NodeJS.ProcessEnv, variable: string): string => env[variable]?.trim() ?? '';

/** Unset or empty: `fallback`. Anything but a whole number in [1, max] fails the boot, naming the variable only. */
function wholeNumber(env: NodeJS.ProcessEnv, variable: string, fallback: number, max = 1024 * 1024 * 1024): number {
  const raw = read(env, variable);
  if (raw === '') return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new InvalidEnvironmentError([variable]);
  return value;
}

function limitsOf(env: NodeJS.ProcessEnv): AttachmentLimitsConfig {
  const defaults = AttachmentLimits.DEFAULTS;
  const limits: AttachmentLimitsConfig = {
    maxFileBytes: wholeNumber(env, 'ATTACHMENT_MAX_FILE_BYTES', defaults.maxFileBytes),
    maxInboundMessageBytes: wholeNumber(env, 'ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES', defaults.maxInboundMessageBytes),
    maxOutboundMessageBytes: wholeNumber(env, 'ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES', defaults.maxOutboundMessageBytes),
    maxFilesPerMessage: wholeNumber(env, 'ATTACHMENT_MAX_FILES_PER_MESSAGE', defaults.maxFilesPerMessage, 100),
  };
  // A file that no message could carry would be uploaded for nothing.
  if (limits.maxFileBytes > Math.min(limits.maxInboundMessageBytes, limits.maxOutboundMessageBytes)) throw new InvalidEnvironmentError(['ATTACHMENT_MAX_FILE_BYTES']);
  return limits;
}

function extraTypesOf(env: NodeJS.ProcessEnv): readonly ExtraAttachmentType[] {
  const raw = read(env, 'ATTACHMENT_EXTRA_TYPES');
  if (raw === '') return [];
  const types = raw.split(',').map((type) => type.trim().toLowerCase());
  if (types.some((type) => !(EXTRA_ATTACHMENT_TYPES as readonly string[]).includes(type))) throw new InvalidEnvironmentError(['ATTACHMENT_EXTRA_TYPES']);
  return [...new Set(types)] as ExtraAttachmentType[];
}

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
  const rest = { limits: limitsOf(env), extraTypes: extraTypesOf(env) };
  return store === 's3' ? { store, s3: s3Of(env), ...rest } : { store, ...rest };
}

export const attachmentsConfig = registerAs('attachments', (): AttachmentsConfig => parseAttachmentsEnv(process.env));
