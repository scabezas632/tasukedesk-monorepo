import sharp from 'sharp';
import type { Metadata } from 'sharp';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { WIDGET_LOGO_CONTENT_TYPE, WIDGET_LOGO_MAX_DIMENSION, WIDGET_LOGO_MAX_UPLOAD_BYTES } from '../../application/ports/widget-logos.js';
import type { WidgetLogoImage, WidgetLogoNormalizer, WidgetLogoRefusal } from '../../application/ports/widget-logos.js';
import { AnimatedWidgetLogoError, InvalidWidgetLogoImageError, UnsupportedWidgetLogoTypeError, WidgetLogoDimensionsTooLargeError, WidgetLogoTooLargeError } from '../../domain/product.errors.js';

type LogoFormat = 'png' | 'jpeg' | 'webp';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

/** The type by the byte signature (as the attachments and the avatars do), never by a name or a declared type: PNG, JPEG, WebP; everything else (SVG...) is none. */
function formatOf(bytes: Uint8Array): LogoFormat | undefined {
  if (startsWith(bytes, PNG)) return 'png';
  if (startsWith(bytes, JPEG)) return 'jpeg';
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'webp';
  return undefined;
}

/** The decoder never handles more pixels than the largest accepted logo (a decompression bomb stops at its header). */
const MAX_INPUT_PIXELS = WIDGET_LOGO_MAX_DIMENSION * WIDGET_LOGO_MAX_DIMENSION;
/**
 * The header read decodes no pixel, so it needs no limit of the decode: with one, a still image over the limit (2000 x 2000) or the stacked frames of an animated one
 * would throw there and be refused as unreadable instead of too large or animated. A sanity cap (libvips' own default) stays, against a header that claims absurd sizes.
 */
const MAX_HEADER_PIXELS = 0x3fff * 0x3fff;
/** High enough for the sharp edges of a mark at 32 px; alpha kept losslessly. */
const WEBP_QUALITY = 90;

/** EXIF orientations 5 to 8 turn the image a quarter: its upright width is its stored height. */
const isQuarterTurn = (orientation: number | undefined): boolean => orientation !== undefined && orientation >= 5 && orientation <= 8;

/**
 * `WidgetLogoNormalizer` with sharp (libvips), after the ADR-0102 avatar normalizer (ADR-0107 §21):
 *
 * 1. at most 256 KB; the type by the byte signature first (PNG, JPEG, WebP; SVG never), and the decoder must agree with it;
 * 2. the header only, to refuse an animated image and one over 1024 px on its longer side (upright) before anything is decoded; `limitInputPixels` bounds the decode;
 * 3. decoded with `failOn: 'error'`, turned upright by its EXIF orientation and encoded as WebP at its own size: never resized (a larger image was refused, so the
 *    administrator knows). sharp writes no metadata unless asked: EXIF (the location included), ICC, XMP and IPTC are dropped. The uploaded bytes are never kept.
 */
export class SharpWidgetLogoNormalizer implements WidgetLogoNormalizer {
  async normalize(bytes: Uint8Array): Promise<Result<WidgetLogoImage, WidgetLogoRefusal>> {
    if (bytes.length === 0) return Err(new InvalidWidgetLogoImageError());
    if (bytes.length > WIDGET_LOGO_MAX_UPLOAD_BYTES) return Err(new WidgetLogoTooLargeError());
    const format = formatOf(bytes);
    if (format === undefined) return Err(new UnsupportedWidgetLogoTypeError());
    const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let metadata: Metadata;
    try {
      metadata = await sharp(input, { limitInputPixels: MAX_HEADER_PIXELS, failOn: 'error', animated: true }).metadata();
    } catch {
      return Err(new InvalidWidgetLogoImageError());
    }
    if (metadata.format !== format) return Err(new UnsupportedWidgetLogoTypeError());
    if ((metadata.pages ?? 1) > 1) return Err(new AnimatedWidgetLogoError());
    const turned = isQuarterTurn(metadata.orientation);
    const width = turned ? metadata.height : metadata.width;
    const height = turned ? metadata.width : metadata.height;
    if (Math.max(width, height) > WIDGET_LOGO_MAX_DIMENSION) return Err(new WidgetLogoDimensionsTooLargeError());
    try {
      const webp = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).rotate().webp({ quality: WEBP_QUALITY, alphaQuality: 100 }).toBuffer();
      return Ok({ bytes: new Uint8Array(webp), contentType: WIDGET_LOGO_CONTENT_TYPE });
    } catch {
      return Err(new InvalidWidgetLogoImageError());
    }
  }
}
