import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import { qrCodeOf } from '../qr-code.js';

const ADDRESS = 'https://academia.example.com/v1/public/certificates/AZjwwXsufDqdQVpuL4s6AYw3mQ0fJm1mRr0bq1Gk9Zs';
const RUN = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g;

/** The modules a path paints, which has to stay inside its square. */
function paintedBy({ size, path }: { readonly size: number; readonly path: string }): boolean[][] {
  const modules = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  expect(path.replace(RUN, '')).toBe('');
  for (const [, x, y, width, back] of path.matchAll(RUN)) {
    expect(back).toBe(width);
    const [from, row, run] = [Number(x), Number(y), Number(width)];
    expect([from >= 0, row >= 0, row < size, run > 0, from + run <= size]).toEqual([true, true, true, true, true]);
    for (let column = from; column < from + run; column += 1) {
      expect(modules[row]?.[column]).toBe(false);
      (modules[row] as boolean[])[column] = true;
    }
  }
  return modules;
}

describe('the QR code of an address', () => {
  it('paints the dark modules of its encoding, with no border of its own', () => {
    const encoded = encode(ADDRESS, { ecc: 'M', border: 0 });
    const code = qrCodeOf(ADDRESS);
    expect(code.size).toBe(encoded.size);
    expect(paintedBy(code)).toEqual(encoded.data);
  });

  it('paints each run of a row once, not module by module', () => {
    expect(qrCodeOf(ADDRESS).path.startsWith('M0 0h7v1h-7z')).toBe(true);
  });
});
