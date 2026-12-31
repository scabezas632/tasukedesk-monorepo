import { APPLICATIONS } from './applications';
import type { ApplicationId } from './applications';

/** What a change is of: one application of the panel, or `general`, the whole panel or more than one application (the brand, the people, the profile of the agent). */
export type ChangelogArea = ApplicationId | 'general';

/** A text of «Cambios recientes» in each language of the panel: Spanish first and English beside it, so a release never ships in one language only. */
export interface ChangelogText {
  readonly es: string;
  readonly en: string;
}

/** One change of a release, in plain words for the people who use the panel: what it is of, a short title and one or two sentences on what they can do now. */
export interface ChangelogChange {
  readonly area: ChangelogArea;
  readonly title: ChangelogText;
  readonly text: ChangelogText;
}

/**
 * One published version (`X.Y.Z`): the day it was released (`YYYY-MM-DD`, the day of its release notes) and what changed for the people who use the panel. `announce` marks a
 * release worth telling everyone about: the panel opens its changes once for each agent (most releases only light «Nuevo» at the version in the rail).
 */
export interface ChangelogRelease {
  readonly version: string;
  readonly date: string;
  readonly announce?: true;
  readonly changes: readonly ChangelogChange[];
}

/** A text in the agent's language; a language the changelog is not written in reads the Spanish one, the panel's first language. */
export const textIn = (text: ChangelogText, locale: string): string => (locale === 'en' ? text.en : text.es);

/** The changes of a release by what they are of: `general` first, then the applications in the order of the panel. An area with no change is left out, and each one keeps the order given. */
export const changesByArea = (changes: readonly ChangelogChange[]): ReadonlyArray<{ readonly area: ChangelogArea; readonly changes: readonly ChangelogChange[] }> =>
  ['general' as const, ...APPLICATIONS]
    .map((area) => ({ area, changes: changes.filter((change) => change.area === area) }))
    .filter((group) => group.changes.length > 0);

const parts = (version: string): readonly number[] => version.split('.').map(Number);

/** Orders two versions `X.Y.Z` by their numbers (so `0.10.0` comes after `0.9.1`): negative when `a` is older, positive when it is newer, zero when they are the same. */
export function compareReleaseVersions(a: string, b: string): number {
  const [left, right] = [parts(a), parts(b)];
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
