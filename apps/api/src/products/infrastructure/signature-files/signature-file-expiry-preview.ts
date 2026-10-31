import type { AttachmentExpiryTotals } from '../../../installation/application/ports/attachment-expiry-preview.js';
import type { SignatureFileExpiryPreview } from '../../../installation/application/ports/signature-file-expiry-preview.js';
import type { CountExpirableSignatureFiles } from '../../application/signature-attachment-expiry.js';

/** Implements installation's `SignatureFileExpiryPreview` (ADR-0072 §10) with the count the purge of the signature files uses, in the organization of the request. */
export class ProductsSignatureFileExpiryPreview implements SignatureFileExpiryPreview {
  constructor(private readonly counter: Pick<CountExpirableSignatureFiles, 'count'>) {}

  countFor(days: number, now: Date): Promise<AttachmentExpiryTotals> {
    return this.counter.count(days, now);
  }
}
