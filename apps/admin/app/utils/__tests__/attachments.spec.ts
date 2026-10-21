import { describe, expect, it } from 'vitest';
import { attachmentUrl, formatBytes, isDownloadable, isExpired, isPreviewable, MAX_FILE_BYTES, MAX_FILES, refusalOf } from '../attachments';

describe('attachments in the panel (ADR-0049)', () => {
  it('previews only the raster images the API shows inline, and only when they may be downloaded', () => {
    expect(isPreviewable({ contentType: 'image/png', scanStatus: 'NOT_SCANNED' })).toBe(true);
    expect(isPreviewable({ contentType: 'image/heic', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPreviewable({ contentType: 'application/pdf', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPreviewable({ contentType: 'image/png', scanStatus: 'INFECTED' })).toBe(false);
    expect(isDownloadable({ scanStatus: 'PENDING' })).toBe(false);
  });

  it('tells an expired file by its expiry instant (ADR-0072 §8)', () => {
    expect(isExpired({ expiredAt: '2027-01-11T03:00:00.000Z' })).toBe(true);
    expect(isExpired({ expiredAt: null })).toBe(false);
  });

  it('downloads through the BFF, never from the API or the store', () => {
    expect(attachmentUrl('t 1', 'a/1')).toBe('/api/tickets/t%201/attachments/a%2F1');
    expect(attachmentUrl('t1', 'a1', true)).toBe('/api/tickets/t1/attachments/a1?disposition=inline');
  });

  it('writes sizes as people read them', () => {
    expect(formatBytes(12, 'es')).toBe('12 B');
    expect(formatBytes(1536, 'es')).toBe('1,5 KB');
    expect(formatBytes(10 * 1024 * 1024, 'en')).toBe('10 MB');
  });

  it('refuses before uploading what the API would refuse, with the same codes', () => {
    expect(refusalOf({ size: 1 }, 0)).toBeUndefined();
    expect(refusalOf({ size: 0 }, 0)).toBe('INVALID_ATTACHMENT');
    expect(refusalOf({ size: MAX_FILE_BYTES + 1 }, 0)).toBe('ATTACHMENT_TOO_LARGE');
    expect(refusalOf({ size: 1 }, MAX_FILES)).toBe('TOO_MANY_ATTACHMENTS');
  });
});
