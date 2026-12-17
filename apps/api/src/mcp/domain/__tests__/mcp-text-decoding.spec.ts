import { describe, expect, it } from 'vitest';
import { decodeMcpText } from '../mcp-text-decoding.js';

const utf16le = (value: string, bom = false): Buffer => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(value, 'utf16le')]);
const utf16be = (value: string, bom = false): Buffer => {
  const swapped = Buffer.from(value, 'utf16le').swap16();
  return Buffer.concat([bom ? Buffer.from([0xfe, 0xff]) : Buffer.alloc(0), swapped]);
};

/** ADR-0157 §4: a text file is read by its byte order mark, or as UTF-8 with a Windows-1252 fallback, so the e-mail is found whatever the encoding. */
describe('decodeMcpText', () => {
  const sample = 'error for maria@example.test: ñ é ✓';

  it('decodes UTF-8 and keeps its byte order mark', () => {
    expect(decodeMcpText(Buffer.from(sample))).toBe(sample);
    expect(decodeMcpText(Buffer.from(`\uFEFF${sample}`))).toBe(`\uFEFF${sample}`);
  });

  it.each([
    ['UTF-16LE with a BOM', utf16le(sample, true)],
    ['UTF-16BE with a BOM', utf16be(sample, true)],
    ['UTF-16LE without a BOM', utf16le(sample)],
    ['UTF-16BE without a BOM', utf16be(sample)],
  ])('decodes %s, with no BOM left in the text', (_name, bytes) => {
    expect(decodeMcpText(bytes)).toBe(sample);
  });

  it('falls back to Windows-1252 when the bytes are not UTF-8', () => {
    expect(decodeMcpText(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0xf1, 0x20, 0x80]))).toBe('café ñ €');
  });

  it('does not take a UTF-8 file with a stray NUL for UTF-16', () => {
    expect(decodeMcpText(Buffer.from('maria@example.test\u0000 end'))).toBe('maria@example.test\u0000 end');
  });

  it('decodes an empty file', () => {
    expect(decodeMcpText(Buffer.alloc(0))).toBe('');
  });
});
