import type { AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError, ScanStatus } from '../../../shared/kernel/attachment-file.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** What the store kept of an upload, and what it is: the name as it is kept, the type detected from the bytes and the scanner's answer. */
export interface StoredCannedResponseFile {
  readonly filename: string;
  readonly type: string;
  readonly contentType: string;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
}

export type CannedResponseFileRefusal = InvalidAttachmentError | AttachmentTooLargeError | AttachmentTypeNotAllowedError;

/**
 * The bytes of a quick reply's own files (ADR-0078 §7): the same attachment store as the messages' (GridFS or S3, ADR-0072 §1), keyed by the file's id in its
 * organization, never by its name. Ticketing implements it with the rules of ADR-0049 unchanged: the type is sniffed from the content and checked against the
 * name and the allowlist, the per-file limit holds, and the optional scanner runs before the bytes are kept.
 */
export interface CannedResponseFileStore {
  /** Checks `content` (`undefined`: the request had no file) and keeps it under `id`, or says why not and keeps nothing. */
  put(tenantId: TenantId, id: string, filename: string, content: Uint8Array | undefined): Promise<Result<StoredCannedResponseFile, CannedResponseFileRefusal>>;
  /** Idempotent: deleting what is not there is fine. */
  delete(tenantId: TenantId, id: string): Promise<void>;
}
