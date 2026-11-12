import type { Option, Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import type {
  AnimatedWidgetLogoError,
  InvalidWidgetLogoImageError,
  UnsupportedWidgetLogoTypeError,
  WidgetLogoDimensionsTooLargeError,
  WidgetLogoTooLargeError,
} from '../../domain/product.errors.js';

/** ADR-0107 §21: one upload is at most 256 KB, cut while it streams in. */
export const WIDGET_LOGO_MAX_UPLOAD_BYTES = 256 * 1024;
/** ADR-0107 §21: the longer side of a logo, in pixels. A larger image is refused, never shrunk: the administrator knows what is shown. */
export const WIDGET_LOGO_MAX_DIMENSION = 1024;

/** The one format logos are stored and served in: WebP keeps transparency (the ADR-0102 avatar precedent). */
export const WIDGET_LOGO_CONTENT_TYPE = 'image/webp';

/** A logo re-encoded: its bytes and the media type it is served with. Never the uploaded bytes, never metadata. */
export interface WidgetLogoImage {
  readonly bytes: Uint8Array;
  readonly contentType: typeof WIDGET_LOGO_CONTENT_TYPE;
}

export type WidgetLogoRefusal = WidgetLogoTooLargeError | UnsupportedWidgetLogoTypeError | WidgetLogoDimensionsTooLargeError | AnimatedWidgetLogoError | InvalidWidgetLogoImageError;

/**
 * ADR-0107 §21: reads the type of an upload from its byte signature (PNG, WebP or JPEG; never SVG), refuses an animated image and one over 1024 px on its longer side
 * before decoding it (with a pixel limit as a backstop against decompression bombs), and re-encodes it, dropping every metadata. The adapter is the only code that
 * knows the imaging library.
 */
export interface WidgetLogoNormalizer {
  normalize(bytes: Uint8Array): Promise<Result<WidgetLogoImage, WidgetLogoRefusal>>;
}

/**
 * ADR-0107 §21: the store of the widget logos, a space of its own in the attachments' file store (the `widget_logos` bucket in GridFS, `<prefix>/<org>/widget-logos/`
 * in S3), outside the attachments' retention (ADR-0072). Keyed by the organization and a reference the store makes: the content hash of the bytes plus a short id of
 * the write, so the URL changes with the content and no two saves ever share bytes (deleting one never removes another's). A fault throws (infrastructure).
 */
export interface WidgetLogoStore {
  /** Writes a logo and answers the reference that names it from now on. */
  put(tenantId: TenantId, logo: WidgetLogoImage): Promise<WidgetLogoRef>;
  /** The logo a reference names in this organization; `None` when it is not stored, or the reference is not one this store makes. */
  open(tenantId: TenantId, ref: WidgetLogoRef): Promise<Option<WidgetLogoImage>>;
  /** Removes a logo; removing what is not there is no error. */
  delete(tenantId: TenantId, ref: WidgetLogoRef): Promise<void>;
}
