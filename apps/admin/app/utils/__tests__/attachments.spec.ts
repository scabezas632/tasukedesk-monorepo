import { describe, expect, it, vi } from 'vitest';
import { attachmentUrl, downloadAttachment, fetchAttachmentBlob, formatBytes, isDownloadable, isExpired, isPlayable, isPreviewable, MAX_FILE_BYTES, MAX_FILES, refusalOf } from '../attachments';

describe('attachments in the panel (ADR-0049)', () => {
  it('previews only the raster images the API shows inline, and only when they may be downloaded', () => {
    expect(isPreviewable({ contentType: 'image/png', scanStatus: 'NOT_SCANNED' })).toBe(true);
    expect(isPreviewable({ contentType: 'image/bmp', scanStatus: 'CLEAN' })).toBe(true);
    expect(isPreviewable({ contentType: 'image/avif', scanStatus: 'CLEAN' })).toBe(true);
    expect(isPreviewable({ contentType: 'image/heic', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPreviewable({ contentType: 'image/tiff', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPreviewable({ contentType: 'application/pdf', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPreviewable({ contentType: 'image/png', scanStatus: 'INFECTED' })).toBe(false);
    expect(isPreviewable({ contentType: 'image/png', scanStatus: 'UNSCANNABLE' })).toBe(false); // ADR-0193 §4: whoever reads it decides
    expect(isDownloadable({ scanStatus: 'UNSCANNABLE' })).toBe(true);
    expect(isDownloadable({ scanStatus: 'PENDING' })).toBe(false);
  });

  it('plays only the webm and mp4 videos, apart from the previews, and only when they may be downloaded (ADR-0123 §5)', () => {
    expect(isPlayable({ contentType: 'video/webm', scanStatus: 'NOT_SCANNED' })).toBe(true);
    expect(isPlayable({ contentType: 'video/mp4', scanStatus: 'CLEAN' })).toBe(true);
    expect(isPlayable({ contentType: 'video/quicktime', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPlayable({ contentType: 'image/png', scanStatus: 'CLEAN' })).toBe(false);
    expect(isPlayable({ contentType: 'video/mp4', scanStatus: 'INFECTED' })).toBe(false);
    expect(isPlayable({ contentType: 'video/webm', scanStatus: 'CLEAN', copying: true })).toBe(false);
    expect(isPreviewable({ contentType: 'video/mp4', scanStatus: 'CLEAN' })).toBe(false);
  });

  it('offers no file whose bytes are still being copied to a moved ticket (ADR-0095 section 4)', () => {
    expect(isDownloadable({ scanStatus: 'CLEAN', copying: true })).toBe(false);
    expect(isPreviewable({ contentType: 'image/png', scanStatus: 'CLEAN', copying: true })).toBe(false);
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

// ADR-0072 §8: a row that is about to expire still has its name, so the panel only learns at the download that its retention ran out (410 ATTACHMENT_EXPIRED).
describe('a download through the BFF', () => {
  const problem = (status: number, code: string): Response =>
    new Response(JSON.stringify({ statusCode: status, data: { code } }), { status, headers: { 'content-type': 'application/json' } });

  it('saves the file under its name when the BFF hands it over', async () => {
    const save = vi.fn();
    const fetcher = vi.fn(() => Promise.resolve(new Response('bytes', { status: 200 })));

    expect(await downloadAttachment('/api/tickets/t1/attachments/a1', 'Cotización.pdf', { fetch: fetcher, save })).toEqual({ ok: true });

    expect(fetcher).toHaveBeenCalledWith('/api/tickets/t1/attachments/a1', { credentials: 'same-origin' });
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'Cotización.pdf');
  });

  it('saves nothing and answers the code of the problem when the file expired meanwhile', async () => {
    const save = vi.fn();
    const outcome = await downloadAttachment('/api/tickets/t1/attachments/a1', 'captura.png', { fetch: () => Promise.resolve(problem(410, 'ATTACHMENT_EXPIRED')), save });

    expect(outcome).toEqual({ ok: false, code: 'ATTACHMENT_EXPIRED' });
    expect(save).not.toHaveBeenCalled();
  });

  it('answers UNKNOWN for a failure that is not a problem, or no answer at all', async () => {
    const save = vi.fn();
    expect(await downloadAttachment('/x', 'a', { fetch: () => Promise.resolve(new Response('<html>', { status: 502 })), save })).toEqual({ ok: false, code: 'UNKNOWN' });
    expect(await downloadAttachment('/x', 'a', { fetch: () => Promise.reject(new TypeError('offline')), save })).toEqual({ ok: false, code: 'UNKNOWN' });
    expect(save).not.toHaveBeenCalled();
  });

  it('answers UNKNOWN and saves nothing when the body breaks off after the answer started', async () => {
    const save = vi.fn();
    const broken = new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError('network')) }), { status: 200 });

    expect(await downloadAttachment('/x', 'a', { fetch: () => Promise.resolve(broken), save })).toEqual({ ok: false, code: 'UNKNOWN' });
    expect(save).not.toHaveBeenCalled();
  });
});

// ADR-0123 §5: a video plays from a blob of the whole download, typed as the video it is, since the BFF hands every file over as application/octet-stream.
describe('a video fetched through the BFF to play in the page', () => {
  it('hands back the bytes typed as the video, fetched with the session of the panel', async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response('bytes', { status: 200, headers: { 'content-type': 'application/octet-stream' } })));

    const outcome = await fetchAttachmentBlob('/api/tickets/t1/attachments/v1', 'video/webm', { fetch: fetcher });

    expect(fetcher).toHaveBeenCalledWith('/api/tickets/t1/attachments/v1', { credentials: 'same-origin' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.blob.type).toBe('video/webm');
    expect(await outcome.blob.text()).toBe('bytes');
  });

  it('answers the code of the refusal, or UNKNOWN when the network or the body fails', async () => {
    const expired = new Response(JSON.stringify({ statusCode: 410, data: { code: 'ATTACHMENT_EXPIRED' } }), { status: 410, headers: { 'content-type': 'application/json' } });
    expect(await fetchAttachmentBlob('/x', 'video/mp4', { fetch: () => Promise.resolve(expired) })).toEqual({ ok: false, code: 'ATTACHMENT_EXPIRED' });
    expect(await fetchAttachmentBlob('/x', 'video/mp4', { fetch: () => Promise.reject(new TypeError('offline')) })).toEqual({ ok: false, code: 'UNKNOWN' });
    const broken = new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError('network')) }), { status: 200 });
    expect(await fetchAttachmentBlob('/x', 'video/mp4', { fetch: () => Promise.resolve(broken) })).toEqual({ ok: false, code: 'UNKNOWN' });
  });
});
