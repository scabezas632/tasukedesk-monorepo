import { TasuCategory } from '@tasuke/sdk';
import { browserStorage } from './inbox-layout';

/**
 * Tasu, the tanuki of the brand, in the seven poses of the product and dressed for each category a brand can choose (ADR-0185). The files are web copies of
 * docs/brand (public/brand/provenance.json): `tools/brand/tasu-copies.py <category>` makes the ones of a new category and says their sizes.
 */
export type TasuPose = 'hello' | 'inbox-zero' | 'searching' | 'fixing' | 'at-work' | 'resting' | 'avatar';
type Sizes = Readonly<Record<TasuPose, readonly [number, number]>>;

/** The pixel size of each web copy, so the browser reserves the room before the image arrives. */
const GENERAL: Sizes = {
  hello: [473, 560],
  'inbox-zero': [560, 551],
  searching: [457, 560],
  fixing: [489, 560],
  'at-work': [496, 560],
  resting: [501, 560],
  avatar: [154, 160],
};
const SIZES: Readonly<Record<TasuCategory, Sizes>> = {
  general: GENERAL,
  construction: {
    hello: [466, 560],
    'inbox-zero': [543, 560],
    searching: [493, 560],
    fixing: [485, 560],
    'at-work': [482, 560],
    resting: [516, 560],
    avatar: [142, 160],
  },
};

export const TASU_POSES = Object.keys(GENERAL) as readonly TasuPose[];
/** In the order they are offered, General first. */
export const TASU_CATEGORIES = Object.keys(SIZES) as readonly TasuCategory[];

export interface TasuPicture {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

/** A category this panel knows; General for any other, which a newer API may answer. */
export const knownTasuCategory = (category: string | null | undefined): TasuCategory => TASU_CATEGORIES.find((known) => known === category) ?? TasuCategory.general;

export function tasuPicture(pose: TasuPose, category: string): TasuPicture {
  const known = knownTasuCategory(category);
  const [width, height] = SIZES[known][pose];
  return { src: `/brand/tasu-${pose}${known === TasuCategory.general ? '' : `-${known}`}.webp`, width, height };
}

const TASU_CATEGORY_KEY = 'tasuke.tasu-category';
type TasuStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The category the panel wore last in this browser, for the pages before the sign-in, which know no organization (ADR-0185 §3). */
export function readStoredTasuCategory(storage: TasuStorage | null = browserStorage()): TasuCategory {
  try {
    return knownTasuCategory(storage?.getItem(TASU_CATEGORY_KEY));
  } catch {
    return TasuCategory.general;
  }
}

/** Keeps it for the next visit. A storage that refuses it is not an error: those pages show General. */
export function storeTasuCategory(category: TasuCategory, storage: TasuStorage | null = browserStorage()): void {
  try {
    storage?.setItem(TASU_CATEGORY_KEY, category);
  } catch {
    // The panel still works.
  }
}
