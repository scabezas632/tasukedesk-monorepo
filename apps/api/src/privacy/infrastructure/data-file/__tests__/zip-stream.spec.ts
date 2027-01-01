import { describe, expect, it } from 'vitest';
import { zipStream, type ZipEntry } from '../zip-stream.js';
import { chunksOf, collect, readZip } from './zip-reader.js';

const modifiedAt = new Date('2027-01-01T10:20:30Z');
const entries: ZipEntry[] = [
  { name: 'index.html', content: '<p>hola</p>'.repeat(100), modifiedAt },
  { name: 'archivos/TD-1/01-año.bin', content: chunksOf('abc', 'def'), modifiedAt },
];

describe('a ZIP written as it is read', () => {
  it('deflates every entry, which every program extracts when its size comes after it, and names them in UTF-8', async () => {
    const zip = await collect(zipStream(entries.map((entry) => (typeof entry.content === 'string' ? entry : { ...entry, content: chunksOf('abc', 'def') }))));
    const [page, file] = readZip(zip);

    expect(page).toMatchObject({ name: 'index.html', method: 8, flags: 0x0808 });
    expect(page!.data.toString()).toBe('<p>hola</p>'.repeat(100));
    expect(file).toMatchObject({ name: 'archivos/TD-1/01-año.bin', method: 8, flags: 0x0808 });
    expect(file!.data.toString()).toBe('abcdef');
    expect(zip.length).toBeLessThan(600);
  });

  it.each([
    ['more entries than the limit', { entries: 2 }],
    ['offsets over the limit', { offset: 50 }],
  ])('writes the ZIP64 records with %s', async (_, limits) => {
    const zip = await collect(zipStream(['a', 'b', 'c'].map((name) => ({ name, content: name.repeat(40), modifiedAt })), limits));

    expect(zip.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(true);
    expect(readZip(zip).map((entry) => entry.data.toString())).toEqual(['a', 'b', 'c'].map((name) => name.repeat(40)));
  });

  it('writes no ZIP64 record when it is not needed', async () => {
    const zip = await collect(zipStream([{ name: 'a', content: 'a', modifiedAt }]));

    expect(zip.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(false);
  });

  it('breaks instead of passing a cut entry as a whole one', async () => {
    async function* halfway(): AsyncIterable<Uint8Array> {
      yield await Promise.resolve(Buffer.from('half'));
      throw new Error('gone');
    }

    await expect(collect(zipStream([{ name: 'a', content: halfway(), modifiedAt }]))).rejects.toThrow('gone');
  });

  it('refuses an entry that does not fit in its 32 bits', async () => {
    await expect(collect(zipStream([{ name: 'a', content: 'aaaaaaaaaa', modifiedAt }], { offset: 5 }))).rejects.toThrow('too large');
  });
});
