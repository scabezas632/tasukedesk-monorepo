import type { ReadSignatureAttachmentContent } from '../../../products/application/signature-attachments.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SignatureImage, SignatureImages } from '../../application/ports/signature-images.port.js';

/**
 * The images of a product's signature for the e-mail of a reply (ADR-0087 §5, §7), read through the products context's own use case: a file that is not the
 * product's, one its retention purged (410) or one the scanner holds back, is `None`. A store that fails throws, and the delivery treats it the same way (the image's label is written).
 */
export class ProductSignatureImages implements SignatureImages {
  constructor(private readonly content: Pick<ReadSignatureAttachmentContent, 'execute'>) {}

  async read(query: { readonly tenantId: TenantId; readonly productId: string; readonly attachmentId: string }): Promise<Option<SignatureImage>> {
    const read = await this.content.execute(query);
    return read.isOk() ? Some(read.unwrap()) : None;
  }
}
