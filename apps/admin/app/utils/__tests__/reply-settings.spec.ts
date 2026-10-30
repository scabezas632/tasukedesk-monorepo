import { parseMessageMarkdown } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { listSignatureFiles, MAX_SIGNATURE_CHARACTERS, MAX_SIGNATURE_FILE_BYTES, MAX_SIGNATURE_FILES, previewSignature, removeSignatureFile, uploadSignatureFile, SIGNATURE_FIELDS, signatureFileRefusalOf, signatureFileUrl, signatureFilesUrl, signatureTooLong, unknownSignatureFields } from '../reply-settings';

const values = { 'agent.displayName': 'Ana Pérez', 'product.name': 'Acme', 'team.name': 'Soporte Acme', 'ticket.number': 'ACM-1042' };

describe('the signature of a product, as its administrator writes it (ADR-0048 §8)', () => {
  it('offers exactly the smart fields the API takes, never the agent e-mail', () => {
    expect([...SIGNATURE_FIELDS]).toEqual(['agent.displayName', 'product.name', 'team.name', 'ticket.number']);
  });

  it('previews a template with sample values, wherever and however each field is written', () => {
    expect(previewSignature('{{agent.displayName}}\n{{ team.name }} · {{product.name}} · {{ticket.number}}', values)).toBe('Ana Pérez\nSoporte Acme · Acme · ACM-1042');
  });

  it('leaves a field the API does not know as it was written, and names it so the screen can say so before saving', () => {
    expect(previewSignature('Hi {{agent.email}}', values)).toBe('Hi {{agent.email}}');
    expect(unknownSignatureFields('{{agent.email}} {{ team.name }} {{customer.name}}')).toEqual(['agent.email', 'customer.name']);
    expect(unknownSignatureFields('{{agent.displayName}}')).toEqual([]);
  });
});

describe('the length of a signature, in the unit of the API (characters of the trimmed NFC text)', () => {
  it('counts a character outside the BMP once and an accent typed in two parts once, and ignores the spaces around it', () => {
    expect(MAX_SIGNATURE_CHARACTERS).toBe(2000);
    expect(signatureTooLong('\u{1F600}'.repeat(2000))).toBe(false);
    expect(signatureTooLong(`  ${'e\u0301'.repeat(2000)}  `)).toBe(false);
    expect(signatureTooLong('x'.repeat(2001))).toBe(true);
  });
});

// ADR-0087 \u00a75: the signature is markdown of the subset; a smart field's value goes in as literal text.
describe('the preview of a signature written in markdown', () => {
  it('puts each sample value in as escaped text: a name with ** or [ never formats or links', () => {
    const preview = previewSignature('*{{agent.displayName}}*', { ...values, 'agent.displayName': '**Ana** [P\u00e9rez](https://e.com)' });
    expect(preview).toBe('*\\*\\*Ana\\*\\* \\[P\u00e9rez\\](https://e.com)*');
    const parsed = parseMessageMarkdown(preview);
    expect(parsed.ok && parsed.document.blocks).toEqual([{ type: 'paragraph', children: [{ type: 'emphasis', children: [{ type: 'text', value: '**Ana** [P\u00e9rez](https://e.com)' }] }] }]);
  });
});

// ADR-0087 \u00a75, A6: the signature's own files (a logo), at most 3 raster images of 1 MiB each, through the BFF.
describe('the files of a signature', () => {
  it('reaches them through the BFF routes of the product, the preview inline', () => {
    expect(signatureFilesUrl('p 1')).toBe('/api/products/p%201/reply-settings/signature-attachments');
    expect(signatureFileUrl('p 1', 'f/1')).toBe('/api/products/p%201/reply-settings/signature-attachments/f%2F1');
    expect(signatureFileUrl('p', 'f', true)).toBe('/api/products/p/reply-settings/signature-attachments/f?disposition=inline');
  });

  it('refuses before uploading what the API would: a fourth file, one over 1 MiB, one that is no raster image, an empty one', () => {
    expect([MAX_SIGNATURE_FILES, MAX_SIGNATURE_FILE_BYTES]).toEqual([3, 1024 * 1024]);
    const png = { size: 100, type: 'image/png' };
    expect(signatureFileRefusalOf(png, [])).toBeUndefined();
    expect(signatureFileRefusalOf({ size: 1024 * 1024, type: 'image/webp' }, [{}, {}])).toBeUndefined();
    expect(signatureFileRefusalOf(png, [{}, {}, {}])).toBe('TOO_MANY_ATTACHMENTS');
    expect(signatureFileRefusalOf({ size: 1024 * 1024 + 1, type: 'image/jpeg' }, [])).toBe('ATTACHMENT_TOO_LARGE');
    expect(signatureFileRefusalOf({ size: 100, type: 'application/pdf' }, [])).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    expect(signatureFileRefusalOf({ size: 0, type: 'image/png' }, [])).toBe('INVALID_ATTACHMENT');
  });
});

describe('the calls of the signature files through the BFF', () => {
  const problem = (code: string, reason?: string) => Object.assign(new Error(code), { data: { data: { code, ...(reason === undefined ? {} : { reason }) } } });

  it('lists, uploads and removes, answering a refusal with its code and reason instead of rejecting', async () => {
    const logo = { id: 'f1', fileName: 'logo.png', size: 3, scanStatus: 'CLEAN' };
    const api = vi.fn().mockResolvedValueOnce({ items: [logo] }).mockResolvedValueOnce(logo).mockResolvedValueOnce(undefined).mockRejectedValueOnce(problem('INVALID_REPLY_SETTINGS', 'ATTACHMENT_IN_USE'));
    expect(await listSignatureFiles(api, 'p')).toEqual([logo]);
    expect(api).toHaveBeenLastCalledWith('/api/products/p/reply-settings/signature-attachments');
    expect(await uploadSignatureFile(api, 'p', new File(['abc'], 'logo.png', { type: 'image/png' }))).toEqual({ ok: true, file: logo });
    const [url, options] = api.mock.calls[1] as [string, { method: string; body: FormData }];
    expect([url, options.method, (options.body.get('file') as File).name]).toEqual(['/api/products/p/reply-settings/signature-attachments', 'POST', 'logo.png']);
    expect(await removeSignatureFile(api, 'p', 'f1')).toEqual({ ok: true });
    expect(api).toHaveBeenLastCalledWith('/api/products/p/reply-settings/signature-attachments/f1', { method: 'DELETE' });
    expect(await removeSignatureFile(api, 'p', 'f1')).toEqual({ ok: false, code: 'INVALID_REPLY_SETTINGS', reason: 'ATTACHMENT_IN_USE' });
  });
});
