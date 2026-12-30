import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { TasuCategory } from '../../../shared/kernel/widget-appearance.js';
import { WIDGET_TASU_POSES } from '../../application/ports/tasu-images.js';
import type { TasuImage, TasuImageSource } from '../../application/ports/tasu-images.js';

/** Every image there is to serve, beside the bundles (packages/widget/scripts/served-bundle.mjs writes them): a closed list, so no text of a request ever names a file. */
const FILES = Object.values(TasuCategory)
  .filter((category) => category !== TasuCategory.GENERAL)
  .flatMap((category) => WIDGET_TASU_POSES.map((pose) => `tasu/${category}/${pose}.webp`));

/** ADR-0185 §4: the images of Tasu read once, when the API starts. One that is not there is no failure: its route answers 404 and the widget shows General. */
export class FileTasuImageSource implements TasuImageSource {
  private readonly images = new Map<string, TasuImage>();

  constructor(directory: string, read: (path: string) => Buffer = readFileSync) {
    for (const file of FILES) {
      try {
        const bytes = read(join(directory, file));
        this.images.set(file, { bytes, hash: createHash('sha256').update(bytes).digest('base64url') });
      } catch {
        // said by `missing`
      }
    }
  }

  image(category: string, pose: string): Option<TasuImage> {
    const found = this.images.get(`tasu/${category}/${pose}.webp`);
    return found === undefined ? None : Some(found);
  }

  missing(): readonly string[] {
    return FILES.filter((file) => !this.images.has(file));
  }
}
