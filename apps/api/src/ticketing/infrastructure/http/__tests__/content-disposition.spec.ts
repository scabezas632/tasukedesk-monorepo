import { describe, expect, it } from 'vitest';
import { contentDisposition } from '../content-disposition.js';

describe('the Content-Disposition of a download (RFC 6266, ADR-0049 §4)', () => {
  it('names the file twice: plain ASCII for old clients and exactly in filename*', () => {
    expect(contentDisposition('attachment', 'Cotización final.pdf')).toBe(`attachment; filename="Cotizaci_n final.pdf"; filename*=UTF-8''Cotizaci%C3%B3n%20final.pdf`);
  });

  it('never lets a quote, a backslash, a line break or a parameter of its own reach the header', () => {
    const header = contentDisposition('inline', 'a"; filename=evil.html\r\nX-Injected: 1\\.png');
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.startsWith('inline; filename="a_; filename=evil.html__X-Injected: 1_.png"; filename*=UTF-8\'\'')).toBe(true);
    expect(header).toContain(`filename*=UTF-8''a%22%3B%20filename%3Devil.html%0D%0AX-Injected%3A%201%5C.png`);
  });

  it('encodes the characters RFC 5987 keeps out of filename*', () => {
    expect(contentDisposition('attachment', "it's (1)*.txt")).toBe(`attachment; filename="it's (1)*.txt"; filename*=UTF-8''it%27s%20%281%29%2A.txt`);
  });
});
