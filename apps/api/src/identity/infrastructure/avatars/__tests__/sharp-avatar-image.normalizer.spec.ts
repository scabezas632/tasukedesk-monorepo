import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AvatarTooLargeError, InvalidAvatarImageError, UnsupportedAvatarTypeError } from '../../../domain/agent-profile.errors.js';
import { SharpAvatarImageNormalizer } from '../sharp-avatar-image.normalizer.js';

const RED = { r: 200, g: 30, b: 30 };
const imageOf = (width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' | 'tiff' = 'png', background = RED): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background } }).toFormat(format).toBuffer();

describe('SharpAvatarImageNormalizer (ADR-0102 §2.2, §2.3)', () => {
  const normalizer = new SharpAvatarImageNormalizer();

  it.each(['png', 'jpeg', 'webp'] as const)('re-encodes a %s as square WebP of 256 and 64 px', async (format) => {
    const normalized = expectOk(await normalizer.normalize(await imageOf(300, 300, format)));
    for (const [bytes, size] of [[normalized.webp256, 256], [normalized.webp64, 64]] as const) {
      const meta = await sharp(bytes).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(['webp', size, size]);
    }
  });

  it('cover-crops a non-square image to its centre', async () => {
    // 800 x 400: blue at both ends, red in the middle 400 px. The square crop keeps the middle only.
    const wide = await sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 0, g: 0, b: 255 } } }).composite([{ input: await imageOf(400, 400), left: 200, top: 0 }]).png().toBuffer();
    const { data } = await sharp(expectOk(await normalizer.normalize(wide)).webp64).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(150); // the left edge of the crop is red, not blue
    expect(data[2]).toBeLessThan(100);
  });

  it('drops every metadata block, the location of an EXIF included', async () => {
    const withExif = await sharp(await imageOf(300, 300, 'jpeg')).withExif({ IFD0: { Copyright: 'Ada', ImageDescription: 'home' }, IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '33/1 26/1 0/1' } }).jpeg().toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const normalized = expectOk(await normalizer.normalize(withExif));
    for (const bytes of [normalized.webp256, normalized.webp64]) {
      const meta = await sharp(bytes).metadata();
      expect([meta.exif, meta.icc, meta.xmp, meta.iptc]).toEqual([undefined, undefined, undefined, undefined]);
      expect(Buffer.from(bytes).includes('Ada')).toBe(false);
    }
  });

  it('turns the image upright by its EXIF orientation before the metadata goes', async () => {
    // Stored 400 x 200, red left and blue right, with orientation 6 (turn 90° clockwise to view): upright it is 200 x 400, red on top and blue below, so the
    // square crop of its middle is red above and blue below. Ignoring the orientation, the crop would be red left and blue right.
    const stored = await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 0, g: 0, b: 255 } } })
      .composite([{ input: await imageOf(200, 200), left: 0, top: 0 }])
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const normalized = expectOk(await normalizer.normalize(stored));
    const { data, info } = await sharp(normalized.webp64).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number): number[] => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    expect(pixel(32, 4)[0]).toBeGreaterThan(150);
    expect(pixel(32, 60)[2]).toBeGreaterThan(150);
    expect((await sharp(normalized.webp64).metadata()).orientation).toBeUndefined();
  });

  it.each([
    ['a GIF', () => imageOf(300, 300, 'gif')],
    ['a TIFF', () => imageOf(300, 300, 'tiff')],
    ['an SVG', () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"/>'))],
  ])('refuses %s by its byte signature, before decoding it', async (_, make) => {
    expectErr(await normalizer.normalize(await make()), UnsupportedAvatarTypeError);
  });

  it('refuses an animated WebP', async () => {
    const frames = await Promise.all([imageOf(200, 200, 'png'), imageOf(200, 200, 'png', { r: 0, g: 0, b: 255 })]);
    const animated = await sharp(frames, { join: { animated: true } }).webp({ loop: 0 }).toBuffer();
    expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
    expectErr(await normalizer.normalize(animated), UnsupportedAvatarTypeError);
  });

  it('refuses an image smaller than 128 px on a side as invalid', async () => {
    expectErr(await normalizer.normalize(await imageOf(127, 300)), InvalidAvatarImageError);
  });

  it('refuses an image over 4096 px on a side as too large, without decoding it', async () => {
    expectErr(await normalizer.normalize(await imageOf(4097, 200)), AvatarTooLargeError);
  });

  it('refuses a file over 5 MB as too large', async () => {
    const png = await imageOf(200, 200);
    expectErr(await normalizer.normalize(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)])), AvatarTooLargeError);
  });

  it('refuses a truncated or corrupt file that only starts like a PNG as invalid', async () => {
    const png = await imageOf(300, 300);
    expectErr(await normalizer.normalize(png.subarray(0, 40)), InvalidAvatarImageError);
    expectErr(await normalizer.normalize(Buffer.concat([png.subarray(0, 8), Buffer.alloc(200, 7)])), InvalidAvatarImageError);
  });

  it('refuses a file whose signature and decoded format disagree (a PNG signature on a JPEG body)', async () => {
    const jpeg = await imageOf(300, 300, 'jpeg');
    const forged = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), jpeg]);
    expect((await normalizer.normalize(forged)).isErr()).toBe(true);
  });
});
