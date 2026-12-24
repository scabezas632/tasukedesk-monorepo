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
/** A PNG whose header claims the size, and little else: what a decompression bomb looks like before it is decoded. */
const claiming = async (width: number, height: number): Promise<Buffer> => sharp({ create: { width, height, channels: 3, background: RED } }).png({ compressionLevel: 9 }).toBuffer();

describe('SharpArticleImageNormalizer (ADR-0170 §1)', () => {
  const normalizer = new SharpArticleImageNormalizer();
  const refusalOf = async (bytes: Uint8Array): Promise<string> => expectErr(await normalizer.normalize(bytes), InvalidArticleImageError).reason;

  it.each(['png', 'jpeg', 'webp'] as const)('writes a %s again as WebP, at its own size when it fits, and says the size', async (format) => {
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
    ['a GIF', () => imageOf(100, 100, 'gif')],
    ['a TIFF', () => imageOf(100, 100, 'tiff')],
    ['an SVG', () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><script>alert(1)</script></svg>'))],
  ])('refuses %s by its bytes', async (_name, make) => {
    expectErr(await normalizer.normalize(await make()), UnsupportedArticleImageTypeError);
  });

  it('refuses an image that moves', async () => {
    const frames = await Promise.all([imageOf(100, 100), imageOf(100, 100, 'png', { r: 0, g: 0, b: 255, alpha: 1 })]);
    expect(await refusalOf(await sharp(frames, { join: { animated: true } }).webp({ loop: 0 }).toBuffer())).toBe('ANIMATED');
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
