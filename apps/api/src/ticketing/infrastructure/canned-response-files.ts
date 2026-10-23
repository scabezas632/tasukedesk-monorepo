import type { CannedResponseFileRefusal, CannedResponseFileStore, StoredCannedResponseFile } from '../../canned-responses/application/ports/canned-response-file.store.js';
import { AttachmentTooLargeError, InvalidAttachmentError } from '../../shared/kernel/attachment-file.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AttachmentStore } from '../application/ports/attachment.store.js';
import type { MalwareScanner } from '../application/ports/malware.scanner.js';
import { sniffAttachment } from '../application/sniff-attachment.js';
import { attachmentNameOf } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import { classifyAttachment, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';

/**
 * Implements the canned-responses port (ADR-0078 §7): a quick reply's own files go through the same checks as a message's upload (ADR-0049, unchanged) and into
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
    const type = classifyAttachment(sniffAttachment(content), name, this.allowedTypes);
    if (type.isErr()) return type;
    const scanStatus = await this.scanner.scan(content);
    const contentType = MEDIA_TYPE_OF[type.unwrap()];
    const stored = await this.store.put({ tenantId, attachmentId: id }, [content], { contentType });
    return Ok({ filename: name, type: type.unwrap(), contentType, size: stored.size, sha256: stored.sha256, scanStatus });
  }

  delete(tenantId: TenantId, id: string): Promise<void> {
    return this.store.delete({ tenantId, attachmentId: id });
  }
}
