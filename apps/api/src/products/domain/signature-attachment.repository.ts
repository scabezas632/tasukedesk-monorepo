import type { Option } from '../../shared/kernel/result.js';
import type { SignatureAttachment } from './signature-attachment.js';

/** The `product_signature_attachments` collection (ADR-0087 §5), in the organization of the context. Writes join the unit of work they are called in. */
export interface SignatureAttachmentRepository {
  add(file: SignatureAttachment): Promise<void>;
  /** The files of a product's signature, attached or detached, in the order of their ids (the order they were uploaded); a value that is not an id names none. */
  listOf(productId: string): Promise<SignatureAttachment[]>;
  /** One file of a product's signature, attached or detached, by its id in any letter case; `None` for a value that is not an id or a file of another product. */
  find(productId: string, attachmentId: string): Promise<Option<SignatureAttachment>>;
  /** Records that the signature stopped having it (idempotent: a second call keeps the first instant). Its row and its bytes stay. */
  markDetached(productId: string, attachmentId: string, at: Date): Promise<void>;
}
