import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { parseStoreEnv, readVariable as read } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import type { StoreSelection } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';
import { AttachmentLimits } from '../../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../../domain/attachment.js';
import { EXTRA_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import type { ExtraAttachmentType } from '../../domain/attachment-type.js';

export type { AttachmentStoreConfig, S3AttachmentsConfig } from '../../../shared/infrastructure/attachment-store/attachment-store.config.js';

/** Where the bytes of the attachments live and how big they may be (ADR-0049 §1-3, P10). The limits are the installation's; a product cannot raise them. */
export interface AttachmentsConfig extends StoreSelection {
  /** `ATTACHMENT_MAX_FILE_BYTES`, `ATTACHMENT_MAX_INBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_OUTBOUND_MESSAGE_BYTES`, `ATTACHMENT_MAX_FILES_PER_MESSAGE`, `ATTACHMENT_MAX_CUSTOMER_BYTES` (ADR-0162 §1), and the quota of the file fields of a ticket (ADR-0143 §5): `ATTACHMENT_MAX_FIELD_FILES`, `ATTACHMENT_MAX_FIELD_BYTES`. */
  readonly limits: AttachmentLimitsConfig;
  /** `ATTACHMENT_EXTRA_TYPES`: types the installation adds to the allowlist, under its own responsibility (`zip`, `mpp`, `xls`). */
  readonly extraTypes: readonly ExtraAttachmentType[];
}

export const DEFAULT_ATTACHMENTS_CONFIG: AttachmentsConfig = { store: 'gridfs', limits: AttachmentLimits.DEFAULTS, extraTypes: [] };

/** ADR-0162 §1: about what Gmail receives in one e-mail; an e-mail and an upload are read whole in memory, so an installation cannot go over it. */
const MAX_CUSTOMER_BYTES = 50 * 1024 * 1024;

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

export function parseAttachmentsEnv(env: NodeJS.ProcessEnv): AttachmentsConfig {
  return { ...parseStoreEnv(env), limits: limitsOf(env), extraTypes: extraTypesOf(env) };
}

export const attachmentsConfig = registerAs('attachments', (): AttachmentsConfig => parseAttachmentsEnv(process.env));
