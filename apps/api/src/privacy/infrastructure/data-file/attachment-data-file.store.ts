import { createHash } from 'node:crypto';
import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { AttachmentContentKey, AttachmentStore } from '../../../ticketing/application/ports/attachment.store.js';
import type { DataFileStore } from '../../application/ports/data-file.store.js';

/** In the store of the attachments, as one more content that is of no ticket: the first one has the id of the file, the others one that comes from it and their number. */
export class AttachmentDataFileStore implements DataFileStore {
  constructor(
    private readonly attachments: AttachmentStore,
    private readonly tenants: TenantContext,
  ) {}

  async put(fileId: string, attempt: number, content: AsyncIterable<Uint8Array>): Promise<number> {
    return (await this.attachments.put(this.keyOf(fileId, attempt), content, { contentType: 'application/zip' })).size;
  }

  async open(fileId: string, attempt: number): Promise<AsyncIterable<Uint8Array> | undefined> {
    const found = await this.attachments.open(this.keyOf(fileId, attempt));
    return found.isSome() ? found.unwrap() : undefined;
  }

  delete(fileId: string, attempt: number): Promise<void> {
    return this.attachments.delete(this.keyOf(fileId, attempt));
  }

  private keyOf(fileId: string, attempt: number): AttachmentContentKey {
    if (attempt === 1) return { tenantId: this.tenants.current(), attachmentId: fileId };
    const hash = createHash('sha256').update(`data-file:${fileId}:${attempt}`).digest('hex');
    return { tenantId: this.tenants.current(), attachmentId: `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}` };
  }
}
