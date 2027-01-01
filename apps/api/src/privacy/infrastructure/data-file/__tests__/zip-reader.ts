import { Readable } from 'node:stream';
import { crc32, inflateRawSync } from 'node:zlib';

/** A reader of the central directory, so that the tests do not trust the writer about itself. */
export function readZip(zip: Buffer): Array<{ name: string; method: number; flags: number; data: Buffer }> {
  let end = zip.length - 22;
  while (zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  let count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  if (end >= 20 && zip.readUInt32LE(end - 20) === 0x07064b50) {
    const record = Number(zip.readBigUInt64LE(end - 12));
    if (zip.readUInt32LE(record) !== 0x06064b50) throw new Error('no ZIP64 record');
    count = Number(zip.readBigUInt64LE(record + 32));
    at = Number(zip.readBigUInt64LE(record + 48));
  }
  return Array.from({ length: count }, () => {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('no central header');
    const [flags, method, crc, size, nameLength, extraLength] = [zip.readUInt16LE(at + 8), zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    let offset = zip.readUInt32LE(at + 42);
    if (offset === 0xffffffff) offset = Number(zip.readBigUInt64LE(at + 46 + nameLength + 4));
    at += 46 + nameLength + extraLength;
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const stored = zip.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(stored) : stored;
    if (crc32(data) !== crc) throw new Error(`bad CRC of ${name}`);
    return { name, method, flags, data };
  });
}

export async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const read: Uint8Array[] = [];
  for await (const chunk of chunks) read.push(chunk);
  return Buffer.concat(read);
}

export const chunksOf = (...parts: string[]): AsyncIterable<Uint8Array> => Readable.from(parts.map((part) => Buffer.from(part)), { objectMode: false });
