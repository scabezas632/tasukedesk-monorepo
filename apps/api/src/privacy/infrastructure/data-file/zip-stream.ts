import { Readable, pipeline } from 'node:stream';
import { crc32, createDeflateRaw } from 'node:zlib';

export interface ZipEntry {
  readonly name: string;
  readonly content: string | Iterable<string> | AsyncIterable<string | Uint8Array>;
  readonly modifiedAt: Date;
}

/** Over them the ZIP64 records are written; a test lowers them instead of writing gigabytes. */
export interface ZipLimits {
  /** Of entries in the classic end record. */
  readonly entries: number;
  /** Of a size or a place in 32 bits. */
  readonly offset: number;
}
const LIMITS: ZipLimits = { entries: 0xffff, offset: 0xffffffff };

/** Sizes and CRC come after the content (bit 3), and the names are UTF-8 (bit 11). */
const FLAGS = 0x0808;
/** Every entry is deflated, a picture too: some programs do not extract one that is stored and says its size after it. */
const DEFLATED = 8;

interface Written {
  readonly name: Buffer;
  readonly time: number;
  readonly date: number;
  readonly crc: number;
  readonly compressed: number;
  readonly size: number;
  readonly offset: number;
}

/** Each field as its width in bytes and its value, little-endian. */
function record(...fields: ReadonlyArray<readonly [2 | 4 | 8, number]>): Buffer {
  const buffer = Buffer.alloc(fields.reduce((total, [width]) => total + width, 0));
  let at = 0;
  for (const [width, value] of fields) {
    if (width === 8) buffer.writeBigUInt64LE(BigInt(value), at);
    else buffer.writeUIntLE(value, at, width);
    at += width;
  }
  return buffer;
}

function dosTime(at: Date): { time: number; date: number } {
  const year = Math.min(Math.max(at.getUTCFullYear(), 1980), 2107);
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}

async function* bytesOf(content: ZipEntry['content']): AsyncIterable<Uint8Array> {
  if (typeof content === 'string') yield Buffer.from(content);
  else for await (const chunk of content) yield typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
}

function deflated(content: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  const deflate = createDeflateRaw();
  // The pipeline destroys `deflate` with the error of the source, and reading it then throws: a cut entry never ends well.
  pipeline(Readable.from(content, { objectMode: false }), deflate, () => {});
  return deflate;
}

export async function* zipStream(entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>, limits: Partial<ZipLimits> = {}): AsyncIterable<Uint8Array> {
  const max = { ...LIMITS, ...limits };
  const written: Written[] = [];
  let offset = 0;
  const out = (chunk: Uint8Array): Uint8Array => {
    offset += chunk.length;
    return chunk;
  };

  for await (const entry of entries) {
    const name = Buffer.from(entry.name);
    const { time, date } = dosTime(entry.modifiedAt);
    const start = offset;
    yield out(record([4, 0x04034b50], [2, 20], [2, FLAGS], [2, DEFLATED], [2, time], [2, date], [4, 0], [4, 0], [4, 0], [2, name.length], [2, 0]));
    yield out(name);

    let crc = 0;
    let size = 0;
    async function* measured(): AsyncIterable<Uint8Array> {
      for await (const chunk of bytesOf(entry.content)) {
        crc = crc32(chunk, crc);
        size += chunk.length;
        yield chunk;
      }
    }
    const from = offset;
    for await (const chunk of deflated(measured())) yield out(chunk);
    const compressed = offset - from;
    if (size >= max.offset || compressed >= max.offset) throw new Error('An entry of the ZIP is too large');
    yield out(record([4, 0x08074b50], [4, crc], [4, compressed], [4, size]));
    written.push({ name, time, date, crc, compressed, size, offset: start });
  }

  const directory = offset;
  for (const { name, time, date, crc, compressed, size, offset: at } of written) {
    const far = at >= max.offset;
    yield out(
      record(
        [4, 0x02014b50], [2, 45], [2, far ? 45 : 20], [2, FLAGS], [2, DEFLATED], [2, time], [2, date], [4, crc], [4, compressed], [4, size],
        [2, name.length], [2, far ? 12 : 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? 0xffffffff : at],
      ),
    );
    yield out(name);
    if (far) yield out(record([2, 0x0001], [2, 8], [8, at]));
  }

  const length = offset - directory;
  const count = written.length;
  const many = count >= max.entries;
  const long = length >= max.offset;
  const far = directory >= max.offset;
  if (many || long || far) {
    const end = offset;
    yield out(record([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, length], [8, directory]));
    yield out(record([4, 0x07064b50], [4, 0], [8, end], [4, 1]));
  }
  const shownCount = many ? 0xffff : count;
  yield out(record([4, 0x06054b50], [2, 0], [2, 0], [2, shownCount], [2, shownCount], [4, long ? 0xffffffff : length], [4, far ? 0xffffffff : directory], [2, 0]));
}
