import type { AttachmentScanUnavailableError, AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError, ScanStatus } from '../../../shared/kernel/attachment-file.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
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

/** The bytes of a kept file, to hand to whoever may read it, with the media type its detected type has and whether a browser may show it inline. */
export interface OpenedCannedResponseFile {
  readonly contentType: string;
  /** A raster image: the only kind the panel previews inline (ADR-0049 §4). */
  readonly inlinable: boolean;
  readonly content: AsyncIterable<Uint8Array>;
}

/** `AttachmentScanUnavailableError`: the configured antivirus did not answer, so nothing was kept and it may be retried (ADR-0193 §2). */
export type CannedResponseFileRefusal = InvalidAttachmentError | AttachmentTooLargeError | AttachmentTypeNotAllowedError | AttachmentScanUnavailableError;

/**
 * The bytes of a quick reply's own files (ADR-0080 §7): the same attachment store as the messages' (GridFS or S3, ADR-0072 §1), keyed by the file's id in its
 * organization, never by its name. Ticketing implements it with the rules of ADR-0049 unchanged: the type is sniffed from the content and checked against the
 * name and the allowlist, the per-file limit holds, and the optional scanner runs before the bytes are kept.
 */
export interface CannedResponseFileStore {
  /** Checks `content` (`undefined`: the request had no file) and keeps it under `id`, or says why not and keeps nothing. */
  put(tenantId: TenantId, id: string, filename: string, content: Uint8Array | undefined): Promise<Result<StoredCannedResponseFile, CannedResponseFileRefusal>>;
  /** The bytes kept under `id`, read as `type` (the type detected at upload); `None` when the store has none. */
  open(tenantId: TenantId, id: string, type: string): Promise<Option<OpenedCannedResponseFile>>;
  /** Idempotent: deleting what is not there is fine. */
  delete(tenantId: TenantId, id: string): Promise<void>;
}
