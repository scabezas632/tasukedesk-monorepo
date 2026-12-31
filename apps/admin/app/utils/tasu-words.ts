import { TasuCategory } from '@tasuke/sdk';

/**
 * What Tasu says in the panel, in the words of the category it is dressed for (ADR-0190). It is always added to a message that already says everything: whoever skips it misses nothing.
 * General says nothing of its own, and a failure, a screen the agent may not use and anything about a deadline never carry a line.
 */

/** How many lines each moment has. An empty inbox is seen every day, so it has several. */
const LINES = {
  allClear: ['first', 'second', 'third'],
  noResults: ['first'],
  notFound: ['first'],
  firstUse: ['first'],
  resting: ['first'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** Nothing left to attend, nothing found, a page that does not exist, a list nobody has started, and a session that is over. */
export type TasuMoment = keyof typeof LINES;
export const TASU_MOMENTS = Object.keys(LINES) as readonly TasuMoment[];

const MILLISECONDS_OF_DAY = 86_400_000;
/** The number of a local day: the same from midnight to midnight for whoever reads, one more the next day. */
const dayNumber = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MILLISECONDS_OF_DAY;

const lineKey = (category: TasuCategory, moment: TasuMoment, line: string): string => `tasu.${category}.says.${moment}.${line}`;

/** The key of the line of a day, the same all day long; none for General. */
export function tasuLineKey(category: TasuCategory, moment: TasuMoment, date: Date): string | undefined {
  if (category === TasuCategory.general) return undefined;
  const lines = LINES[moment];
  return lineKey(category, moment, lines[dayNumber(date) % lines.length]!);
}

/** Every line a category has, for the catalogs to hold. */
export const tasuLineKeys = (category: TasuCategory): readonly string[] => TASU_MOMENTS.flatMap((moment) => LINES[moment].map((line) => lineKey(category, moment, line)));

/** A greeting of `utils/greeting.ts` (`auth.greeting.…`) in the words of a category, which has its own version of each one. */
export const tasuGreetingKey = (category: TasuCategory, greeting: string): string =>
  category === TasuCategory.general ? greeting : greeting.replace(/^auth\./, `tasu.${category}.`);
