import type { TenantContext } from '../../../shared/infrastructure/tenancy/tenant-context.js';
import type { AttachmentContentKey, AttachmentStore } from '../../../ticketing/application/ports/attachment.store.js';
import type { DataFileStore } from '../../application/ports/data-file.store.js';

/** In the store of the attachments, as one more content that is of no ticket: its key is the id of the file, and the request is the only one that knows it. */
export class AttachmentDataFileStore implements DataFileStore {
  constructor(
    private readonly attachments: AttachmentStore,
    private readonly tenants: TenantContext,
  ) {}

  async put(fileId: string, content: AsyncIterable<Uint8Array>): Promise<number> {
    return (await this.attachments.put(this.keyOf(fileId), content, { contentType: 'application/zip' })).size;
  }

  async open(fileId: string): Promise<AsyncIterable<Uint8Array> | undefined> {
    const found = await this.attachments.open(this.keyOf(fileId));
    return found.isSome() ? found.unwrap() : undefined;
  }

  delete(fileId: string): Promise<void> {
    return this.attachments.delete(this.keyOf(fileId));
  }

  private keyOf(attachmentId: string): AttachmentContentKey {
    return { tenantId: this.tenants.current(), attachmentId };
  }
}
