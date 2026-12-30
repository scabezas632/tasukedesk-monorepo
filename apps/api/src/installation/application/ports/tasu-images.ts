import type { Option } from '../../../shared/kernel/result.js';

/** The moments in which the widget and the academy show Tasu, the mascot (`TASU_ART` in packages/widget). */
export const WIDGET_TASU_POSES = ['inbox-zero', 'fixing', 'searching'] as const;

/** One image of Tasu, as WebP: the same for every product and every page, with no data of anyone. */
export interface TasuImage {
  readonly bytes: Uint8Array;
  /** SHA-256 of `bytes`, base64url: its ETag. */
  readonly hash: string;
}

/**
 * ADR-0185 §4: the images of Tasu of each category but General, whose three travel in the widget's own file. Read once when the API starts, then served from memory;
 * `None` for a category or a pose that is not one of them, or whose file the installation lacks.
 */
export interface TasuImageSource {
  image(category: string, pose: string): Option<TasuImage>;
}
