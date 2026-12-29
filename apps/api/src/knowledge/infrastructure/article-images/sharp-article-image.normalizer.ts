import sharp from 'sharp';
import type { Metadata, Sharp } from 'sharp';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { ArticleImageNormalizer, ArticleImageUploadRefusal, NormalizedArticleImage } from '../../application/ports/article-images.js';
import { ArticleImageTooLargeError, InvalidArticleImageError, UnsupportedArticleImageTypeError } from '../../domain/article-image.errors.js';
import { MAX_ARTICLE_IMAGE_BYTES } from '../../domain/article-image.js';

type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
const GIF = [0x47, 0x49, 0x46, 0x38];

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean => bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

/** The type by its byte signature, as the logos and the avatars do: never by a name or a declared type. */
function formatOf(bytes: Uint8Array): ImageFormat | undefined {
  if (startsWith(bytes, PNG)) return 'png';
  if (startsWith(bytes, JPEG)) return 'jpeg';
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'webp';
  if (startsWith(bytes, GIF)) return 'gif';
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

/** ADR-0179 §9, an image that moves: twice the width it is read at, the pixels of all its frames together (12 seconds of a screen of 1200 × 700 at 10 a second, some 5 seconds of work), */
const MAX_ANIMATED_SIDE = 1400;
const MAX_ANIMATED_PIXELS = 100_000_000;
/** and how hard it is squeezed: more takes twice as long and saves next to nothing. */
const ANIMATED_EFFORT = 2;

/**
 * `ArticleImageNormalizer` with sharp (libvips), as the logos of the widget (ADR-0107 §21): the signature first and the decoder must agree with it, then the header to refuse what is too big
 * before anything is decoded, then the image upright, shrunk and written again as WebP. sharp writes no metadata unless asked: EXIF, with the place of a photo, ICC, XMP and IPTC are dropped.
 * The uploaded bytes are never kept. A GIF or a WebP that moves goes on moving (ADR-0179 §9), without an end: whoever reads it pauses it. A PNG that moves cannot, and is refused.
 */
export class SharpArticleImageNormalizer implements ArticleImageNormalizer {
  /** The last of those that move: each one waits for the one before, so that together they hold one of the few threads of the process, which its files and its hashes need too. */
  private moving: Promise<unknown> = Promise.resolve();

  /** `heaviest`: the bytes that one that moves may weigh once it is written again. */
  constructor(private readonly heaviest = MAX_ARTICLE_IMAGE_BYTES) {}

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
    if (format === 'png' && isAnimatedPng(input)) return Err(new InvalidArticleImageError('ANIMATED'));
    const moves = (metadata.pages ?? 1) > 1;
    // The height of one that moves is that of all its frames, one under the other.
    if (metadata.width * metadata.height > (moves ? MAX_ANIMATED_PIXELS : MAX_DECODED_PIXELS)) return Err(new InvalidArticleImageError('TOO_MANY_PIXELS'));
    try {
      const { data, info } = await (moves ? this.inTurn(() => written(animated(input))) : written(still(input)));
      // A rough WebP may grow when it is written again, and whoever reads the article downloads all of it.
      if (moves && data.length > this.heaviest) return Err(new InvalidArticleImageError('TOO_MANY_PIXELS'));
      return Ok({ bytes: new Uint8Array(data), width: info.width, height: info.pageHeight ?? info.height });
    } catch {
      return Err(new InvalidArticleImageError('UNREADABLE'));
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.moving.then(work);
    this.moving = turn.catch(() => undefined);
    return turn;
  }
}

const within = (side: number) => ({ width: side, height: side, fit: 'inside', withoutEnlargement: true }) as const;

const written = (image: Sharp) => image.toBuffer({ resolveWithObject: true });

const still = (input: Buffer): Sharp => sharp(input, { limitInputPixels: MAX_DECODED_PIXELS, failOn: 'error' }).rotate().resize(within(MAX_SIDE)).webp({ quality: WEBP_QUALITY, alphaQuality: 100 });

const animated = (input: Buffer): Sharp =>
  sharp(input, { limitInputPixels: MAX_ANIMATED_PIXELS, failOn: 'error', animated: true }).resize(within(MAX_ANIMATED_SIDE)).webp({ quality: WEBP_QUALITY, alphaQuality: 100, effort: ANIMATED_EFFORT, loop: 0 });
