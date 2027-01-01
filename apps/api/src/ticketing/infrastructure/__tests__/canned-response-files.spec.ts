import { describe, expect, it } from 'vitest';
import { FILES } from '../../../../test/support/files.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AttachmentScanUnavailableError, AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError, ScanStatus } from '../../../shared/kernel/attachment-file.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { MalwareScannerUnavailable } from '../../application/ports/malware.scanner.js';
import { AttachmentLimits } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { TicketingCannedResponseFiles } from '../canned-response-files.js';

const ID = '00000000-0000-7000-8000-000000000101';
const key = { tenantId: TEST_TENANT_ID, attachmentId: ID };

describe('TicketingCannedResponseFiles (ADR-0080 §7, the rules of ADR-0049)', () => {
  const make = (scanStatus: ScanStatus = ScanStatus.NOT_SCANNED) => {
    const store = new InMemoryAttachmentStore();
    const scannedIds: string[] = [];
    const files = new TicketingCannedResponseFiles(store, { scan: (_, attachmentId) => (scannedIds.push(attachmentId), Promise.resolve(scanStatus)) }, { ...AttachmentLimits.DEFAULTS, maxFileBytes: 1024 }, DEFAULT_ATTACHMENT_TYPES);
    return { store, files, scannedIds };
  };

  it('sniffs, scans and keeps the bytes under the id, answering the cleaned name and what it measured', async () => {
    const { store, files, scannedIds } = make(ScanStatus.CLEAN);
    const stored = expectOk(await files.put(TEST_TENANT_ID, ID, 'C:\\fakepath\\Cotización.pdf ', FILES.pdf));
    expect(stored).toMatchObject({ filename: 'Cotización.pdf', type: 'pdf', contentType: 'application/pdf', size: FILES.pdf.length, scanStatus: 'CLEAN' });
    expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await store.open(key)).isSome()).toBe(true);
    expect(scannedIds).toEqual([ID]);
  });

  it.each<[string, string, Uint8Array | undefined, abstract new (...args: never[]) => DomainError]>([
    ['no file', 'a.pdf', undefined, InvalidAttachmentError],
    ['an empty file', 'a.pdf', new Uint8Array(0), InvalidAttachmentError],
    ['a name with nothing left', '///', FILES.pdf, InvalidAttachmentError],
    ['a file over the per-file limit', 'a.pdf', new Uint8Array(2048), AttachmentTooLargeError],
    ['an executable whatever it is called', 'factura.pdf', FILES.exe, AttachmentTypeNotAllowedError],
  ])('refuses %s and keeps nothing', async (_, name, content, error) => {
    const { store, files } = make();
    expectErr(await files.put(TEST_TENANT_ID, ID, name, content), error);
    expect((await store.open(key)).isNone()).toBe(true);
  });

  it('refuses a file, to retry it, and keeps nothing while the antivirus does not answer (ADR-0193 §2)', async () => {
    const store = new InMemoryAttachmentStore();
    const files = new TicketingCannedResponseFiles(store, { scan: () => Promise.reject(new MalwareScannerUnavailable()) }, AttachmentLimits.DEFAULTS, DEFAULT_ATTACHMENT_TYPES);
    expectErr(await files.put(TEST_TENANT_ID, ID, 'a.pdf', FILES.pdf), AttachmentScanUnavailableError);
    expect(store.size()).toBe(0);
  });

  it('names an image by what its bytes are, and never draws a bitmap in place: mail programs would not (ADR-0166)', async () => {
    const { files } = make();
    expect(expectOk(await files.put(TEST_TENANT_ID, ID, 'image.png', FILES.bmp))).toMatchObject({ filename: 'image.bmp', type: 'bmp', contentType: 'image/bmp' });
    expect((await files.open(TEST_TENANT_ID, ID, 'bmp')).unwrap()).toMatchObject({ contentType: 'image/bmp', inlinable: false });
  });

  it('deletes the bytes, idempotently', async () => {
    const { store, files } = make();
    expectOk(await files.put(TEST_TENANT_ID, ID, 'a.pdf', FILES.pdf));
    await files.delete(TEST_TENANT_ID, ID);
    await files.delete(TEST_TENANT_ID, ID);
    expect((await store.open(key)).isNone()).toBe(true);
  });

  it('opens the bytes kept, with the media type of the detected type; only a raster image is inline', async () => {
    const { files } = make();
    expectOk(await files.put(TEST_TENANT_ID, ID, 'a.pdf', FILES.pdf));
    const pdf = (await files.open(TEST_TENANT_ID, ID, 'pdf')).unwrap();
    expect(pdf).toMatchObject({ contentType: 'application/pdf', inlinable: false });
    const chunks: Uint8Array[] = [];
    for await (const chunk of pdf.content) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(FILES.pdf));
    expect((await files.open(TEST_TENANT_ID, ID, 'png')).unwrap()).toMatchObject({ contentType: 'image/png', inlinable: true });
  });

  it('opens nothing when the store has no bytes', async () => {
    const { files } = make();
    expect((await files.open(TEST_TENANT_ID, ID, 'pdf')).isNone()).toBe(true);
  });

  it('opens a file of a type it no longer knows as plain bytes, never inline', async () => {
    const { files } = make();
    expectOk(await files.put(TEST_TENANT_ID, ID, 'a.pdf', FILES.pdf));
    expect((await files.open(TEST_TENANT_ID, ID, 'gone')).unwrap()).toMatchObject({ contentType: 'application/octet-stream', inlinable: false });
  });
});
