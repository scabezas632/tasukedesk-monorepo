import type { CannedResponseFileRefusal, CannedResponseFileStore, OpenedCannedResponseFile, StoredCannedResponseFile } from '../../canned-responses/application/ports/canned-response-file.store.js';
import { AttachmentTooLargeError, InvalidAttachmentError } from '../../shared/kernel/attachment-file.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { scanUpload } from '../application/pending-upload.js';
import type { AttachmentStore } from '../application/ports/attachment.store.js';
import type { MalwareScanner } from '../application/ports/malware.scanner.js';
import { sniffAttachment } from '../application/sniff-attachment.js';
import { attachmentNameOf } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import { ATTACHMENT_TYPES, attachmentNameOfType, classifyAttachment, INLINE_ATTACHMENT_TYPES, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';

/**
 * Implements the canned-responses port (ADR-0080 §7): a quick reply's own files go through the same checks as a message's upload (ADR-0049, unchanged) and into
 * the same attachment store, keyed by id. The name, the bytes, the per-file limit, the type sniffed from the content against the name and the allowlist (no
 * executables, scripts, macros, HTML or SVG whatever they are called), then the optional scanner, then the store. What it refuses keeps nothing.
 */
export class TicketingCannedResponseFiles implements CannedResponseFileStore {
  constructor(
    private readonly store: AttachmentStore,
    private readonly scanner: MalwareScanner,
    private readonly limits: AttachmentLimitsConfig,
    private readonly allowedTypes: readonly AttachmentType[],
  ) {}

  async put(tenantId: TenantId, id: string, filename: string, content: Uint8Array | undefined): Promise<Result<StoredCannedResponseFile, CannedResponseFileRefusal>> {
    if (content === undefined) return Err(new InvalidAttachmentError('FILE_MISSING'));
    const name = attachmentNameOf(filename);
    if (name === undefined) return Err(new InvalidAttachmentError('FILENAME'));
    if (content.length === 0) return Err(new InvalidAttachmentError('EMPTY'));
    if (content.length > this.limits.maxFileBytes) return Err(new AttachmentTooLargeError('FILE'));
    const type = classifyAttachment(sniffAttachment(content, this.allowedTypes), name, this.allowedTypes);
    if (type.isErr()) return type;
    const scanned = await scanUpload(this.scanner, content, id);
    if (scanned.isErr()) return scanned;
    const contentType = MEDIA_TYPE_OF[type.unwrap()];
    const stored = await this.store.put({ tenantId, attachmentId: id }, [content], { contentType });
    return Ok({ filename: attachmentNameOf(attachmentNameOfType(name, type.unwrap())) ?? name, type: type.unwrap(), contentType, size: stored.size, sha256: stored.sha256, scanStatus: scanned.unwrap() });
  }

  /** The bytes under `id`, typed as detected at upload; a type ticketing no longer knows is plain bytes, never inline (ADR-0049 §4). */
  async open(tenantId: TenantId, id: string, type: string): Promise<Option<OpenedCannedResponseFile>> {
    const content = await this.store.open({ tenantId, attachmentId: id });
    if (content.isNone()) return None;
    const known = (ATTACHMENT_TYPES as readonly string[]).includes(type) ? (type as AttachmentType) : undefined;
    return Some({
      contentType: known === undefined ? 'application/octet-stream' : MEDIA_TYPE_OF[known],
      inlinable: known !== undefined && INLINE_ATTACHMENT_TYPES.includes(known),
      content: content.unwrap(),
    });
  }

  delete(tenantId: TenantId, id: string): Promise<void> {
    return this.store.delete({ tenantId, attachmentId: id });
  }
}
