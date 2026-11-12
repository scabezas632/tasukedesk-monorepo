import sharp from 'sharp';
import type { Color } from 'sharp';
import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AnimatedWidgetLogoError, InvalidWidgetLogoImageError, UnsupportedWidgetLogoTypeError, WidgetLogoDimensionsTooLargeError, WidgetLogoTooLargeError } from '../../../domain/product.errors.js';
import { SharpWidgetLogoNormalizer } from '../sharp-widget-logo.normalizer.js';

const RED = { r: 200, g: 30, b: 30, alpha: 1 };
const imageOf = (width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' | 'tiff' = 'png', background: Color = RED): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 4, background } }).toFormat(format).toBuffer();

describe('SharpWidgetLogoNormalizer (ADR-0107 §21)', () => {
  const normalizer = new SharpWidgetLogoNormalizer();

  it.each(['png', 'jpeg', 'webp'] as const)('re-encodes a %s as WebP at its own size, never resized', async (format) => {
    const logo = expectOk(await normalizer.normalize(await imageOf(320, 64, format)));
    expect(logo.contentType).toBe('image/webp');
    const meta = await sharp(logo.bytes).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 320, 64]);
  });

  it('keeps transparency', async () => {
    const logo = expectOk(await normalizer.normalize(await imageOf(100, 40, 'png', { r: 0, g: 0, b: 0, alpha: 0 })));
    expect((await sharp(logo.bytes).metadata()).hasAlpha).toBe(true);
  });

  it('accepts exactly 1024 px on the longer side', async () => {
    expectOk(await normalizer.normalize(await imageOf(1024, 200)));
  });

  it('drops every metadata block, EXIF and its location included', async () => {
    const withExif = await sharp(await imageOf(300, 100, 'jpeg')).withExif({ IFD0: { Copyright: 'Ada', ImageDescription: 'home' }, IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '33/1 26/1 0/1' } }).jpeg().toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const logo = expectOk(await normalizer.normalize(withExif));
    const meta = await sharp(logo.bytes).metadata();
    expect([meta.exif, meta.icc, meta.xmp, meta.iptc, meta.orientation]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(Buffer.from(logo.bytes).includes('Ada')).toBe(false);
  });

  it('turns the image upright by its EXIF orientation, and measures it upright', async () => {
    const stored = await sharp(await imageOf(400, 100, 'jpeg')).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const meta = await sharp(expectOk(await normalizer.normalize(stored)).bytes).metadata();
    expect([meta.width, meta.height]).toEqual([100, 400]);
  });

  it.each([
    ['a GIF', () => imageOf(100, 100, 'gif')],
    ['a TIFF', () => imageOf(100, 100, 'tiff')],
    ['an SVG', () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><script>alert(1)</script></svg>'))],
    ['an SVG behind a PNG name, which is only its bytes', () => Promise.resolve(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'))],
  ])('refuses %s by its byte signature', async (_, make) => {
    expectErr(await normalizer.normalize(await make()), UnsupportedWidgetLogoTypeError);
  });

  it('refuses an animated WebP', async () => {
    const frames = await Promise.all([imageOf(100, 100), imageOf(100, 100, 'png', { r: 0, g: 0, b: 255, alpha: 1 })]);
    const animated = await sharp(frames, { join: { animated: true } }).webp({ loop: 0 }).toBuffer();
    expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
    expectErr(await normalizer.normalize(animated), AnimatedWidgetLogoError);
  });

  it('refuses an animated WebP whose stacked frames are over the pixel limit of the decode as animated, not invalid', async () => {
    const frames = await Promise.all([0, 1, 2].map((blue) => imageOf(600, 600, 'png', { r: 0, g: 0, b: blue * 100, alpha: 1 })));
    const animated = await sharp(frames, { join: { animated: true } }).webp({ loop: 0 }).toBuffer();
    expect(animated.length).toBeLessThan(256 * 1024);
    expectErr(await normalizer.normalize(animated), AnimatedWidgetLogoError);
  });

  it.each([
    ['wide', 1025, 100],
    ['tall', 100, 1025],
    ['over the pixel limit of the decode', 2000, 2000],
    ['just over it', 1100, 1100],
  ])('refuses an image over 1024 px on its longer side (%s), never shrinking it', async (_, width, height) => {
    expectErr(await normalizer.normalize(await imageOf(width, height)), WidgetLogoDimensionsTooLargeError);
  });

  it('refuses more than 256 KB as too large', async () => {
    const png = await imageOf(100, 100);
    expectErr(await normalizer.normalize(Buffer.concat([png, Buffer.alloc(256 * 1024)])), WidgetLogoTooLargeError);
  });

  it('refuses no bytes, a truncated file and one that only starts like a PNG as invalid', async () => {
    const png = await imageOf(300, 100);
    expectErr(await normalizer.normalize(new Uint8Array(0)), InvalidWidgetLogoImageError);
    expectErr(await normalizer.normalize(png.subarray(0, 40)), InvalidWidgetLogoImageError);
    expectErr(await normalizer.normalize(Buffer.concat([png.subarray(0, 8), Buffer.alloc(200, 7)])), InvalidWidgetLogoImageError);
  });

  it('refuses a file whose header reads but whose image data is corrupt as invalid', async () => {
    const png = await imageOf(300, 100);
    const corrupt = Buffer.concat([png.subarray(0, 50), Buffer.alloc(png.length - 50, 0xa5)]);
    expectErr(await normalizer.normalize(corrupt), InvalidWidgetLogoImageError);
  });
});
