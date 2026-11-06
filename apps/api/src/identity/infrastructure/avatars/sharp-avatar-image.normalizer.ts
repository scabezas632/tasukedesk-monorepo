import sharp from 'sharp';
import type { Metadata } from 'sharp';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { AvatarImageNormalizer, NormalizedAvatar } from '../../application/ports/agent-avatars.js';
import { AVATAR_MAX_DIMENSION, AVATAR_MAX_SOURCE_BYTES, AVATAR_MIN_DIMENSION, avatarImageTypeOf } from '../../domain/agent-avatar.js';
import { AvatarTooLargeError, InvalidAvatarImageError, UnsupportedAvatarTypeError } from '../../domain/agent-profile.errors.js';

type NormalizeError = AvatarTooLargeError | UnsupportedAvatarTypeError | InvalidAvatarImageError;

/** The decoder never handles more pixels than the largest accepted image (a decompression bomb stops at its header). */
const MAX_INPUT_PIXELS = AVATAR_MAX_DIMENSION * AVATAR_MAX_DIMENSION;
/** Good enough for a face at 256 px, small enough to serve on every list. */
const WEBP_QUALITY = 82;

/** EXIF orientations 5 to 8 turn the image a quarter: its upright width is its stored height. */
const isQuarterTurn = (orientation: number | undefined): boolean => orientation !== undefined && orientation >= 5 && orientation <= 8;

/**
 * `AvatarImageNormalizer` with sharp (libvips), the only code that knows the imaging library (ADR-0102 §2.2, §2.3):
 *
 * 1. the type by the byte signature first (PNG, JPEG, WebP), and the decoder must agree with it;
 * 2. the header only, to refuse an animated image and the dimensions outside 128-4096 px before anything is decoded, with `limitInputPixels` as a backstop;
 * 3. decoded with `failOn: 'error'` (a truncated or corrupt file is refused), turned upright by its EXIF orientation, cover-cropped to its centre when it is not
 *    square, and encoded as WebP 256 and 64. sharp writes no metadata unless asked (`keepMetadata`/`withMetadata` are never called): EXIF (the location
 *    included), ICC, XMP and IPTC are dropped. The original bytes are never kept.
 */
export class SharpAvatarImageNormalizer implements AvatarImageNormalizer {
  async normalize(bytes: Uint8Array): Promise<Result<NormalizedAvatar, NormalizeError>> {
    if (bytes.length > AVATAR_MAX_SOURCE_BYTES) return Err(new AvatarTooLargeError());
    const type = avatarImageTypeOf(bytes);
    if (type.isNone()) return Err(new UnsupportedAvatarTypeError());
    const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: true } as const;
    let metadata: Metadata;
    try {
      metadata = await sharp(input, options).metadata();
    } catch {
      return Err(new InvalidAvatarImageError());
    }
    if (metadata.format !== type.unwrap()) return Err(new UnsupportedAvatarTypeError());
    if ((metadata.pages ?? 1) > 1) return Err(new UnsupportedAvatarTypeError()); // an animated WebP (or a multi-page file)
    const turned = isQuarterTurn(metadata.orientation);
    const width = turned ? metadata.height : metadata.width;
    const height = turned ? metadata.width : metadata.height;
    if (width > AVATAR_MAX_DIMENSION || height > AVATAR_MAX_DIMENSION) return Err(new AvatarTooLargeError());
    if (width < AVATAR_MIN_DIMENSION || height < AVATAR_MIN_DIMENSION) return Err(new InvalidAvatarImageError());
    try {
      // Decoded once, upright, to raw pixels: both variants are cut from the same pixels with no lossy step in between.
      const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).rotate().raw().toBuffer({ resolveWithObject: true });
      const raw = { raw: { width: info.width, height: info.height, channels: info.channels } } as const;
      const [webp256, webp64] = await Promise.all(
        [256, 64].map((size) => sharp(data, raw).resize(size, size, { fit: 'cover', position: 'centre' }).webp({ quality: WEBP_QUALITY }).toBuffer()),
      );
      if (webp256 === undefined || webp64 === undefined) return Err(new InvalidAvatarImageError());
      return Ok({ webp256: new Uint8Array(webp256), webp64: new Uint8Array(webp64) });
    } catch {
      return Err(new InvalidAvatarImageError());
    }
  }
}
