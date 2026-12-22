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

/** One store of the attachments: GridFS, or S3 with its settings. */
export type AttachmentStoreConfig = { readonly store: 'gridfs' } | { readonly store: 's3'; readonly s3: S3AttachmentsConfig };

/** Where the bytes of the attachments live and how big they may be (ADR-0049 §1-3, P10). The limits are the installation's; a product cannot raise them. */
export interface AttachmentsConfig {
  /** `ATTACHMENT_STORE`: `gridfs` (default, the organization's database) or `s3`. */
  readonly store: 'gridfs' | 's3';
  readonly s3?: S3AttachmentsConfig;
  /**
   * `ATTACHMENT_STORE_PREVIOUS` and `ATTACHMENT_PREVIOUS_S3_*` (ADR-0072 §4): the store the attachments are moving away from, during a change of store. New
   * content goes to the current store only; what it does not have yet is read from this one. Unset, no transition. Never the current store itself.
   */
  readonly previous?: AttachmentStoreConfig;
  /** `ATTACHMENT_MAX_FILE_BYTES`, `ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_FILES_PER_MESSAGE`, `ATTACHMENT_MAX_CUSTOMER_BYTES` (ADR-0162 §1), and the quota of the file fields of a ticket (ADR-0143 §5): `ATTACHMENT_MAX_FIELD_FILES`, `ATTACHMENT_MAX_FIELD_BYTES`. */
  readonly limits: AttachmentLimitsConfig;
  /** `ATTACHMENT_EXTRA_TYPES`: types the installation adds to the allowlist, under its own responsibility (`zip`, `mpp`). */
  readonly extraTypes: readonly ExtraAttachmentType[];
}

export const DEFAULT_ATTACHMENTS_CONFIG: AttachmentsConfig = { store: 'gridfs', limits: AttachmentLimits.DEFAULTS, extraTypes: [] };

/** ADR-0162 §1: about what Gmail receives in one e-mail; an e-mail and an upload are read whole in memory, so an installation cannot go over it. */
const MAX_CUSTOMER_BYTES = 50 * 1024 * 1024;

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
  const maxCustomerBytes = read(env, 'ATTACHMENT_MAX_CUSTOMER_BYTES') === '' ? undefined : wholeNumber(env, 'ATTACHMENT_MAX_CUSTOMER_BYTES', MAX_CUSTOMER_BYTES, MAX_CUSTOMER_BYTES);
  const limits: AttachmentLimitsConfig = {
    maxFileBytes: wholeNumber(env, 'ATTACHMENT_MAX_FILE_BYTES', defaults.maxFileBytes),
    maxInboundMessageBytes: wholeNumber(env, 'ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES', defaults.maxInboundMessageBytes),
    maxOutboundMessageBytes: wholeNumber(env, 'ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES', defaults.maxOutboundMessageBytes),
    maxFilesPerMessage: wholeNumber(env, 'ATTACHMENT_MAX_FILES_PER_MESSAGE', defaults.maxFilesPerMessage, 100),
    maxFieldFiles: wholeNumber(env, 'ATTACHMENT_MAX_FIELD_FILES', defaults.maxFieldFiles, 100),
    maxFieldBytes: wholeNumber(env, 'ATTACHMENT_MAX_FIELD_BYTES', defaults.maxFieldBytes),
    ...(maxCustomerBytes === undefined ? {} : { maxCustomerBytes }),
  };
  // A file that no message could carry would be uploaded for nothing.
  if (limits.maxFileBytes > Math.min(limits.maxInboundMessageBytes, limits.maxOutboundMessageBytes)) throw new InvalidEnvironmentError(['ATTACHMENT_MAX_FILE_BYTES']);
  // It raises the limit of what comes in, never lowers it.
  if (maxCustomerBytes !== undefined && maxCustomerBytes < limits.maxInboundMessageBytes) throw new InvalidEnvironmentError(['ATTACHMENT_MAX_CUSTOMER_BYTES']);
  return limits;
}

function extraTypesOf(env: NodeJS.ProcessEnv): readonly ExtraAttachmentType[] {
  const raw = read(env, 'ATTACHMENT_EXTRA_TYPES');
  if (raw === '') return [];
  const types = raw.split(',').map((type) => type.trim().toLowerCase());
  if (types.some((type) => !(EXTRA_ATTACHMENT_TYPES as readonly string[]).includes(type))) throw new InvalidEnvironmentError(['ATTACHMENT_EXTRA_TYPES']);
  return [...new Set(types)] as ExtraAttachmentType[];
}

/** The S3 settings under `<variables>_BUCKET`, `_REGION`, `_PREFIX`, `_KMS_KEY_ID` and `_ENDPOINT`: the same shape and rules for the current store and the previous one. */
function s3Of(env: NodeJS.ProcessEnv, variables: 'ATTACHMENT_S3' | 'ATTACHMENT_PREVIOUS_S3'): S3AttachmentsConfig {
  const name = (suffix: string): string => `${variables}_${suffix}`;
  const bucket = read(env, name('BUCKET'));
  const region = read(env, name('REGION'));
  const missing = [...(bucket === '' ? [name('BUCKET')] : []), ...(region === '' ? [name('REGION')] : [])];
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new InvalidEnvironmentError([name('BUCKET')]);
  if (!/^[a-z]{2}(-[a-z0-9]+)+-\d$/.test(region)) throw new InvalidEnvironmentError([name('REGION')]);
  const rawPrefix = env[name('PREFIX')] === undefined ? 'attachments' : read(env, name('PREFIX'));
  const prefix = rawPrefix.replace(/^\/+|\/+$/g, '');
  if (prefix.length > 200 || !/^[A-Za-z0-9!_.*'()/-]*$/.test(prefix) || prefix.split('/').some((segment) => segment === '' && prefix !== '')) throw new InvalidEnvironmentError([name('PREFIX')]);
  const kmsKeyId = read(env, name('KMS_KEY_ID'));
  const endpoint = read(env, name('ENDPOINT'));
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
  const store = read(env, 'ATTACHMENT_STORE_PREVIOUS').toLowerCase();
  if (store === '') return undefined;
  if (store !== 'gridfs' && store !== 's3') throw new InvalidEnvironmentError(['ATTACHMENT_STORE_PREVIOUS']);
  const previous: AttachmentStoreConfig = store === 's3' ? { store, s3: s3Of(env, 'ATTACHMENT_PREVIOUS_S3') } : { store };
  if (sameStore(current, previous)) throw new InvalidEnvironmentError(['ATTACHMENT_STORE_PREVIOUS']);
  return previous;
}

export function parseAttachmentsEnv(env: NodeJS.ProcessEnv): AttachmentsConfig {
  const store = read(env, 'ATTACHMENT_STORE').toLowerCase() || 'gridfs';
  if (store !== 'gridfs' && store !== 's3') throw new InvalidEnvironmentError(['ATTACHMENT_STORE']);
  const current: AttachmentStoreConfig = store === 's3' ? { store, s3: s3Of(env, 'ATTACHMENT_S3') } : { store };
  const previous = previousOf(env, current);
  return { ...current, ...(previous === undefined ? {} : { previous }), limits: limitsOf(env), extraTypes: extraTypesOf(env) };
}

export const attachmentsConfig = registerAs('attachments', (): AttachmentsConfig => parseAttachmentsEnv(process.env));
