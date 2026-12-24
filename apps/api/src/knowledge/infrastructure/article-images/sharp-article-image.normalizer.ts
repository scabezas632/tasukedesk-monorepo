import sharp from 'sharp';
import type { Metadata } from 'sharp';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { ArticleImageNormalizer, ArticleImageUploadRefusal, NormalizedArticleImage } from '../../application/ports/article-images.js';
import { ArticleImageTooLargeError, InvalidArticleImageError, UnsupportedArticleImageTypeError } from '../../domain/article-image.errors.js';
import { MAX_ARTICLE_IMAGE_BYTES } from '../../domain/article-image.js';

type ImageFormat = 'png' | 'jpeg' | 'webp';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean => bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

/** The type by its byte signature, as the logos and the avatars do: never by a name or a declared type. */
function formatOf(bytes: Uint8Array): ImageFormat | undefined {
  if (startsWith(bytes, PNG)) return 'png';
  if (startsWith(bytes, JPEG)) return 'jpeg';
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'webp';
  return undefined;
}

/** Whether a PNG declares frames (`acTL`, before its first image data): libvips reads it as a still image, so the header it answers does not tell. */
function isAnimatedPng(bytes: Buffer): boolean {
  for (let at = PNG.length; at + 8 <= bytes.length; ) {
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
    at += 12 + bytes.readUInt32BE(at); // length, type and checksum around the data
  }
  return false;
}

/** The longer side of what is kept: twice the width an article is read at. */
const MAX_SIDE = 2000;
/** What is decoded at most, so a small file that claims a huge image stops at its header. A 24 megapixel photo, what a phone takes by default, goes in. */
const MAX_DECODED_PIXELS = 25_000_000;
/** The header read decodes no pixel: without a limit of its own an image over the one above would be told unreadable instead of too big. libvips' own default stays. */
const MAX_HEADER_PIXELS = 0x3fff * 0x3fff;
/** Enough for the small letters of a screenshot. */
const WEBP_QUALITY = 85;

/**
 * `ArticleImageNormalizer` with sharp (libvips), as the logos of the widget (ADR-0107 §21): the signature first and the decoder must agree with it, then the header to refuse what moves or is
 * too big before anything is decoded, then the image upright, shrunk and written again as WebP. sharp writes no metadata unless asked: EXIF, with the place of a photo, ICC, XMP and IPTC
 * are dropped. The uploaded bytes are never kept.
 */
export class SharpArticleImageNormalizer implements ArticleImageNormalizer {
  async normalize(bytes: Uint8Array): Promise<Result<NormalizedArticleImage, ArticleImageUploadRefusal>> {
    if (bytes.length === 0) return Err(new InvalidArticleImageError('UNREADABLE'));
    if (bytes.length > MAX_ARTICLE_IMAGE_BYTES) return Err(new ArticleImageTooLargeError());
    const format = formatOf(bytes);
    if (format === undefined) return Err(new UnsupportedArticleImageTypeError());
    const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let metadata: Metadata;
    try {
      metadata = await sharp(input, { limitInputPixels: MAX_HEADER_PIXELS, failOn: 'error', animated: true }).metadata();
    } catch {
      return Err(new InvalidArticleImageError('UNREADABLE'));
    }
    if (metadata.format !== format) return Err(new UnsupportedArticleImageTypeError());
    if ((metadata.pages ?? 1) > 1 || (format === 'png' && isAnimatedPng(input))) return Err(new InvalidArticleImageError('ANIMATED'));
    if (metadata.width * metadata.height > MAX_DECODED_PIXELS) return Err(new InvalidArticleImageError('TOO_MANY_PIXELS'));
    try {
      const { data, info } = await sharp(input, { limitInputPixels: MAX_DECODED_PIXELS, failOn: 'error' })
        .rotate()
        .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY, alphaQuality: 100 })
        .toBuffer({ resolveWithObject: true });
      return Ok({ bytes: new Uint8Array(data), width: info.width, height: info.height });
    } catch {
      return Err(new InvalidArticleImageError('UNREADABLE'));
    }
  }
}
