import type { Option } from '../../../shared/kernel/result.js';

/** The precompressed forms a bundle may carry (ADR-0113 decision 2), in the order the API prefers them. */
export const WIDGET_BUNDLE_ENCODINGS = ['br', 'gzip'] as const;
export type WidgetBundleEncoding = (typeof WIDGET_BUNDLE_ENCODINGS)[number];

/** The widget bundle this installation serves (ADR-0113 §3): the same file for every product and every page, with no data of anyone. */
export interface WidgetBundle {
  /** The served file as built: one ES module, without its sourceMappingURL line. */
  readonly identity: Uint8Array;
  /** The precompressed forms that were found and decode to `identity`; a missing or broken one is left out, never served. */
  readonly encoded: Readonly<Partial<Record<WidgetBundleEncoding, Uint8Array>>>;
  /** SHA-256 of `identity`, base64url: what the ETag of each form is built from. */
  readonly hash: string;
}

/** Where the bundle comes from: read once when the API starts, then served from memory. `None` when the installation has no bundle. */
export interface WidgetBundleSource {
  current(): Option<WidgetBundle>;
}
