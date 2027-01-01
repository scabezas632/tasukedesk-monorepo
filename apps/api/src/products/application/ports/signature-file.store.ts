import type { AttachmentScanUnavailableError, AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError, ScanStatus } from '../../../shared/kernel/attachment-file.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** What the store kept of an upload, and what it is: the name as it is kept, the type detected from the bytes and the scanner's answer. */
export interface StoredSignatureFile {
  readonly filename: string;
  readonly type: string;
  readonly contentType: string;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
}

/** The bytes of a kept file, with the media type its detected type has and whether a browser may show it inline. */
export interface OpenedSignatureFile {
  readonly contentType: string;
  /** A raster image: the only kind the panel previews inline (ADR-0049 §4). */
  readonly inlinable: boolean;
  readonly content: AsyncIterable<Uint8Array>;
}

/** `AttachmentScanUnavailableError`: the configured antivirus did not answer, so nothing was kept and it may be retried (ADR-0193 §2). */
export type SignatureFileRefusal = InvalidAttachmentError | AttachmentTooLargeError | AttachmentTypeNotAllowedError | AttachmentScanUnavailableError;

/**
 * The bytes of a signature's own files (ADR-0087 §5): the same attachment store as the messages' and the quick replies' (GridFS or S3, ADR-0072 §1), keyed by
 * the file's id in its organization, never by its name. Ticketing implements it with the rules of ADR-0049 (the type sniffed from the content and checked
 * against the name, the optional scanner before the bytes are kept), here with only the raster types a browser draws and a per-file limit of 1 MiB.
 */
export interface SignatureFileStore {
  /** Checks `content` (`undefined`: the request had no file) and keeps it under `id`, or says why not and keeps nothing. */
  put(tenantId: TenantId, id: string, filename: string, content: Uint8Array | undefined): Promise<Result<StoredSignatureFile, SignatureFileRefusal>>;
  /** The bytes kept under `id`, read as `type` (the type detected at upload); `None` when the store has none. */
  open(tenantId: TenantId, id: string, type: string): Promise<Option<OpenedSignatureFile>>;
  /** Idempotent: deleting what is not there is fine. */
  delete(tenantId: TenantId, id: string): Promise<void>;
}
