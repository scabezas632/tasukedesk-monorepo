import { TenantRows } from '../../../../../test/in-memory/tenant-rows.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../../shared/kernel/uuid.js';
import { copySignatureAttachment } from '../../../domain/signature-attachment.js';
import type { SignatureAttachment } from '../../../domain/signature-attachment.js';
import type { SignatureAttachmentRepository } from '../../../domain/signature-attachment.repository.js';

/** The in-memory twin of `product_signature_attachments`, for use case tests; the contract suite holds it to the Mongo one. */
export class InMemorySignatureAttachmentRepository implements SignatureAttachmentRepository {
  private readonly rows = new TenantRows<SignatureAttachment>();

  add(file: SignatureAttachment): Promise<void> {
    this.rows.set(file.id, copySignatureAttachment(file));
    return Promise.resolve();
  }

  listOf(productId: string): Promise<SignatureAttachment[]> {
    const product = canonicalUuid(productId);
    const files = this.rows.values().filter((file) => file.productId === product);
    return Promise.resolve(files.sort((a, b) => (a.id < b.id ? -1 : 1)).map(copySignatureAttachment));
  }

  find(productId: string, attachmentId: string): Promise<Option<SignatureAttachment>> {
    const product = canonicalUuid(productId);
    const id = canonicalUuid(attachmentId);
    const file = id === undefined ? undefined : this.rows.get(id);
    return Promise.resolve(file === undefined || file.productId !== product ? None : Some(copySignatureAttachment(file)));
  }

  markDetached(productId: string, attachmentId: string, at: Date): Promise<void> {
    const product = canonicalUuid(productId);
    const id = canonicalUuid(attachmentId);
    const file = id === undefined ? undefined : this.rows.get(id);
    if (file !== undefined && file.productId === product && file.detachedAt === null) this.rows.set(file.id, { ...file, detachedAt: new Date(at) });
    return Promise.resolve();
  }

  clear(): void {
    this.rows.clear();
  }
}
