import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import type { Color } from 'sharp';
import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { ArticleImageTooLargeError, InvalidArticleImageError, UnsupportedArticleImageTypeError } from '../../../domain/article-image.errors.js';
import { MAX_ARTICLE_IMAGE_BYTES } from '../../../domain/article-image.js';
import { SharpArticleImageNormalizer } from '../sharp-article-image.normalizer.js';

const RED = { r: 200, g: 30, b: 30, alpha: 1 };
const imageOf = (width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' | 'tiff' = 'png', background: Color = RED): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 4, background } }).toFormat(format).toBuffer();
const BLUE = { r: 30, g: 30, b: 200, alpha: 1 };
/** Two frames, the second one shown twice as long. */
const moving = async (format: 'gif' | 'webp', width: number, height: number, second: Color = BLUE): Promise<Buffer> => {
  const frames = await Promise.all([imageOf(width, height), imageOf(width, height, 'png', second)]);
  return sharp(frames, { join: { animated: true } }).toFormat(format, { loop: 3, delay: [100, 200] }).toBuffer();
};
/** A GIF of that size whose frames change one pixel each: next to nothing to send, and all of it to decode. */
const longGif = (width: number, height: number, frames: number): Buffer => {
  const u16 = (value: number): number[] => [value & 0xff, value >> 8];
  const frame = Buffer.from([0x21, 0xf9, 4, 0, 8, 0, 0, 0, 0x2c, 0, 0, 0, 0, ...u16(1), ...u16(1), 0, 2, 2, 0x44, 1, 0]);
  return Buffer.concat([Buffer.from('GIF89a'), Buffer.from([...u16(width), ...u16(height), 0x80, 0, 0, 200, 30, 30, 30, 30, 200]), ...Array.from({ length: frames }, () => frame), Buffer.from([0x3b])]);
};
/** A PNG whose header claims the size, and little else: what a decompression bomb looks like before it is decoded. */
const claiming = async (width: number, height: number): Promise<Buffer> => sharp({ create: { width, height, channels: 3, background: RED } }).png({ compressionLevel: 9 }).toBuffer();

describe('SharpArticleImageNormalizer (ADR-0170 §1)', () => {
  const normalizer = new SharpArticleImageNormalizer();
  const refusalOf = async (bytes: Uint8Array): Promise<string> => expectErr(await normalizer.normalize(bytes), InvalidArticleImageError).reason;

  it.each(['png', 'jpeg', 'webp', 'gif'] as const)('writes a %s again as WebP, at its own size when it fits, and says the size', async (format) => {
    const image = expectOk(await normalizer.normalize(await imageOf(640, 200, format)));
    const meta = await sharp(image.bytes).metadata();
    expect([meta.format, meta.width, meta.height, image.width, image.height]).toEqual(['webp', 640, 200, 640, 200]);
  });

  it.each([
    ['a wide one', 4000, 1000, 2000, 500],
    ['a tall one', 1000, 4000, 500, 2000],
    ['one at the limit', 2000, 2000, 2000, 2000],
  ])('shrinks %s to 2000 px on its longer side, and never enlarges', async (_name, width, height, keptWidth, keptHeight) => {
    const image = expectOk(await normalizer.normalize(await imageOf(width, height)));
    expect([image.width, image.height]).toEqual([keptWidth, keptHeight]);
  });

  it('drops the metadata, the place where a photo was taken included', async () => {
    const photo = await sharp(await imageOf(300, 100, 'jpeg')).withExif({ IFD0: { Copyright: 'Ada', ImageDescription: 'home' }, IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '33/1 26/1 0/1' } }).jpeg().toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const image = expectOk(await normalizer.normalize(photo));
    const meta = await sharp(image.bytes).metadata();
    expect([meta.exif, meta.icc, meta.xmp, meta.iptc, meta.orientation]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(Buffer.from(image.bytes).includes('Ada')).toBe(false);
  });

  it('turns a photo upright before it measures it', async () => {
    const stored = await sharp(await imageOf(3000, 1000, 'jpeg')).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const image = expectOk(await normalizer.normalize(stored));
    expect(image).toMatchObject({ height: 2000 });
    expect(image.width).toBeLessThan(image.height);
  });

  it('keeps transparency', async () => {
    const image = expectOk(await normalizer.normalize(await imageOf(100, 40, 'png', { r: 0, g: 0, b: 0, alpha: 0 })));
    expect((await sharp(image.bytes).metadata()).hasAlpha).toBe(true);
  });

  it.each([
    ['a TIFF', () => imageOf(100, 100, 'tiff')],
    ['an SVG', () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><script>alert(1)</script></svg>'))],
  ])('refuses %s by its bytes', async (_name, make) => {
    expectErr(await normalizer.normalize(await make()), UnsupportedArticleImageTypeError);
  });

  describe('an image that moves (ADR-0179 §9)', () => {
    const framesOf = async (bytes: Uint8Array) => {
      const { format, pages, delay, loop, width, pageHeight } = await sharp(bytes, { animated: true }).metadata();
      return { format, pages, delay, loop, width, height: pageHeight };
    };

    it.each(['gif', 'webp'] as const)('keeps a %s as a WebP that moves as it did, and goes on until somebody pauses it', async (format) => {
      const image = expectOk(await normalizer.normalize(await moving(format, 640, 200)));
      expect(image).toMatchObject({ width: 640, height: 200 });
      expect(await framesOf(image.bytes)).toEqual({ format: 'webp', pages: 2, delay: [100, 200], loop: 0, width: 640, height: 200 });
    });

    it('shrinks each of its frames to 1400 px on its longer side', async () => {
      const image = expectOk(await normalizer.normalize(await moving('gif', 1600, 800)));
      expect(image).toMatchObject({ width: 1400, height: 700 });
      expect(await framesOf(image.bytes)).toMatchObject({ pages: 2, width: 1400, height: 700 });
    });

    it('keeps its transparency', async () => {
      const image = expectOk(await normalizer.normalize(await moving('gif', 100, 40, { r: 0, g: 0, b: 0, alpha: 0 })));
      expect((await sharp(image.bytes, { animated: true }).metadata()).hasAlpha).toBe(true);
    });

    it('drops its metadata too', async () => {
      const signed = await sharp(await moving('webp', 100, 40), { animated: true }).withExif({ IFD0: { Copyright: 'Ada' } }).webp().toBuffer();
      expect(signed.includes('Ada')).toBe(true);
      expect(Buffer.from(expectOk(await normalizer.normalize(signed)).bytes).includes('Ada')).toBe(false);
    });

    it('counts the pixels of all its frames, however little the file weighs', async () => {
      const [short, long] = [longGif(2000, 1000, 50), longGif(2000, 1000, 51)];
      expect(long.length).toBeLessThan(2000);
      expect(await refusalOf(long)).toBe('TOO_MANY_PIXELS');
      expect(expectOk(await normalizer.normalize(short))).toMatchObject({ width: 1400, height: 700 });
    });

    it('refuses one that is cut before its first frame ends, and a WebP that is cut anywhere; a GIF cut later is kept with what it has, as a browser shows it', async () => {
      const [gif, webp] = [await moving('gif', 300, 100), await moving('webp', 300, 100)];
      const second = gif.lastIndexOf(Buffer.from([0x21, 0xf9, 0x04]));
      expect(await refusalOf(gif.subarray(0, Math.floor(second / 2)))).toBe('UNREADABLE');
      expect(await refusalOf(webp.subarray(0, webp.length - 10))).toBe('UNREADABLE');
      expect(expectOk(await normalizer.normalize(gif.subarray(0, second + 30)))).toMatchObject({ width: 300, height: 100 });
    });

    it('refuses one that would weigh more than what is uploaded once it is written again', async () => {
      const bytes = await moving('gif', 300, 100);
      const weighs = expectOk(await normalizer.normalize(bytes)).bytes.length;
      expectOk(await new SharpArticleImageNormalizer(weighs).normalize(bytes));
      expect(expectErr(await new SharpArticleImageNormalizer(weighs - 1).normalize(bytes), InvalidArticleImageError).reason).toBe('TOO_MANY_PIXELS');
    });

    it('writes them one at a time, so that together they leave room for the rest, and goes on after one that fails', async () => {
      const gif = longGif(2000, 1000, 5);
      const cut = gif.subarray(0, 30);
      const busy: number[] = [];
      const watch = (): void => void busy.push(sharp.counters().process + sharp.counters().queue);
      sharp.queue.on('change', watch);
      const taken = await Promise.all([gif, cut, gif, gif].map((bytes) => normalizer.normalize(bytes)));
      sharp.queue.off('change', watch);
      expect(taken.map((result) => result.isOk())).toEqual([true, false, true, true]);
      expect(Math.max(...busy)).toBe(1);
    });
  });

  it('refuses a PNG that moves, which the decoder would keep the first frame of, and not one whose data only looks like it', async () => {
    const still = await imageOf(10, 10, 'png');
    const afterHeader = 8 + 25; // the signature and the IHDR chunk
    const chunk = (type: string, data: Buffer): Buffer => {
      const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
      const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
      length.writeUInt32BE(data.length);
      crc.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, crc]);
    };
    const inserted = (extra: Buffer): Buffer => Buffer.concat([still.subarray(0, afterHeader), extra, still.subarray(afterHeader)]);
    expect(await refusalOf(inserted(chunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]))))).toBe('ANIMATED');
    expectOk(await normalizer.normalize(inserted(chunk('tEXt', Buffer.from('Comment\0acTL', 'latin1')))));
  });

  it('refuses more pixels than it decodes, however little the file weighs, and takes a photo of a phone', async () => {
    const bomb = await claiming(6000, 5000);
    expect(bomb.length).toBeLessThan(MAX_ARTICLE_IMAGE_BYTES);
    expect(await refusalOf(bomb)).toBe('TOO_MANY_PIXELS');
    expect(expectOk(await normalizer.normalize(await imageOf(5712, 4284, 'jpeg')))).toMatchObject({ width: 2000, height: 1500 });
  });

  it('refuses more bytes than an image may weigh', async () => {
    expectErr(await normalizer.normalize(Buffer.concat([await imageOf(100, 100), Buffer.alloc(MAX_ARTICLE_IMAGE_BYTES)])), ArticleImageTooLargeError);
  });

  it('refuses nothing, half a file, one that only starts like an image and one whose data is broken', async () => {
    const png = await imageOf(300, 100);
    expect(await refusalOf(new Uint8Array(0))).toBe('UNREADABLE');
    expect(await refusalOf(png.subarray(0, 40))).toBe('UNREADABLE');
    expect(await refusalOf(Buffer.concat([png.subarray(0, 8), Buffer.alloc(200, 7)]))).toBe('UNREADABLE');
    expect(await refusalOf(Buffer.concat([png.subarray(0, 50), Buffer.alloc(png.length - 50, 0xa5)]))).toBe('UNREADABLE');
  });
});
