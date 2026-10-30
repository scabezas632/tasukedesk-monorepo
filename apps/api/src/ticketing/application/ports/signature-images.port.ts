import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/** An image of a product's signature with its bytes (ADR-0087 §5). PERSONAL DATA: the file name, which only reaches the customer's e-mail. */
export interface SignatureImage {
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * The images a product's signature shows inline, for the e-mail of a reply (ADR-0087 §7), served by the products context. `None` when one cannot be served
 * (no such file of the product, or one the scanner holds back); the reply then shows its label instead and still leaves.
 */
export interface SignatureImages {
  read(query: { readonly tenantId: TenantId; readonly productId: string; readonly attachmentId: string }): Promise<Option<SignatureImage>>;
}
