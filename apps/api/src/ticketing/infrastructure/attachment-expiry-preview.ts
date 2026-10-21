import type { AttachmentExpiryPreview, AttachmentExpiryTerms, AttachmentExpiryTotals } from '../../installation/application/ports/attachment-expiry-preview.js';
import type { ExpirableAttachmentsCounter } from '../application/attachment-expiry.js';

/** Implements installation's `AttachmentExpiryPreview` (ADR-0072 §10) with the counter the expiry uses, in the organization of the request. */
export class TicketingAttachmentExpiryPreview implements AttachmentExpiryPreview {
  constructor(private readonly counter: Pick<ExpirableAttachmentsCounter, 'count'>) {}

  countFor(terms: AttachmentExpiryTerms, now: Date): Promise<AttachmentExpiryTotals> {
    return this.counter.count({ days: terms.days, startsFrom: terms.startsFrom }, now);
  }
}
