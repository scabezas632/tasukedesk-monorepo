import { describe, expect, it } from 'vitest';
import { ATTACHMENT_TYPES, INLINE_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { ticketingCannedResponseInlineImages } from '../canned-response-attachment-copier.js';

/** ADR-0087 §2: a quick reply's text shows inline what a message would once it is inserted: ticketing's raster images, nothing else. */
describe('ticketingCannedResponseInlineImages', () => {
  it('shows inline exactly the raster images a browser draws (ADR-0049 §4)', () => {
    expect(ATTACHMENT_TYPES.filter((type) => ticketingCannedResponseInlineImages.showsInline(type))).toEqual([...INLINE_ATTACHMENT_TYPES]);
    expect(['png', 'jpeg', 'gif', 'webp'].every((type) => ticketingCannedResponseInlineImages.showsInline(type))).toBe(true);
  });

  it.each(['pdf', 'heic', 'svg', 'exe', ''])('never shows %j inline', (type) => {
    expect(ticketingCannedResponseInlineImages.showsInline(type)).toBe(false);
  });
});
