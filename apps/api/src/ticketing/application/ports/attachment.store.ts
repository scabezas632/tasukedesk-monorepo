import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** Which content: the attachment's id, in the organization it belongs to. The content of one organization is never found from another one. */
export interface AttachmentContentKey {
  readonly tenantId: TenantId;
  readonly attachmentId: string;
}

/** Bytes in chunks: a request body, a store stream, or a buffer already in memory. */
export type ByteSource = AsyncIterable<Uint8Array> | Iterable<Uint8Array>;

/** What the store measured while it wrote the bytes: the size and the SHA-256 (hex) of exactly what it keeps. */
export interface StoredAttachmentContent {
  readonly size: number;
  readonly sha256: string;
}

/**
 * Where the bytes of the attachments live (ADR-0049 §1, P10): GridFS in the organization's database (single-server installs) or an S3 bucket (the AWS pilot).
 * Content only: what the file is (its name, type, scan status, message) is the `attachments` collection's. Writes never join a unit of work: an upload is
 * stored first as pending, and the use case that writes the message links it in its own transaction.
 *
 * - `put` streams the bytes in and answers what it kept; writing an id twice replaces the content (an upload retried after a failure).
 * - `open` streams them out, `None` when the store has nothing under the key (a store that only answers "denied" for a missing object counts as nothing).
 * - `delete` is idempotent: deleting what is not there is fine.
 *
 * No file name ever reaches the store (golden rule 7): keys are ids.
 */
export interface AttachmentStore {
  put(key: AttachmentContentKey, content: ByteSource, options: { readonly contentType: string }): Promise<StoredAttachmentContent>;
  open(key: AttachmentContentKey): Promise<Option<AsyncIterable<Uint8Array>>>;
  delete(key: AttachmentContentKey): Promise<void>;
}
