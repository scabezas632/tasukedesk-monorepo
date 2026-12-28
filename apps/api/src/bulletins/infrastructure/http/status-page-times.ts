import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import { dayOfWall, MS_PER_DAY, wallOf } from '../../../shared/kernel/zoned-time.js';

const TAGS: Readonly<Record<CustomerLanguage, string>> = { es: 'es-CL', en: 'en-US' };
const CLOCKS: Readonly<Record<CustomerLanguage, Intl.DateTimeFormatOptions>> = {
  es: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  en: { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' },
};
/** What `Intl` adds to the name of a zone whose hour never changes, and nobody says: «hora estándar de Colombia». */
const STANDARD = / estándar| Standard/;
/** How it writes the zone of no country. */
const NOBODYS_ZONE = 'GMT+00:00';
const MONTHS_OF_A_YEAR = 12;

/** The hours of a status page (ADR-0173 §8): all of them in one zone, which it names. */
export interface StatusPageTimes {
  /** «hora de Chile», «Chile Time»; a zone without a name says how far it is from UTC. */
  readonly zone: string;
  /** «10:42», «10:42 AM»: always in one line. */
  readonly clock: (at: Date) => string;
  /** «27 dic», «Dec 27». */
  readonly shortDay: (at: Date) => string;
  /** The same, of the day that was so many before today. */
  readonly daysAgo: (days: number) => string;
  /** «27 de diciembre», «December 27». */
  readonly day: (at: Date) => string;
  /** «domingo 27 de diciembre», «Sunday, December 27». */
  readonly weekday: (at: Date) => string;
  /** «Diciembre», and its year when there is a later month of that name. */
  readonly month: (at: Date) => string;
  /** The leaf of a calendar. */
  readonly leaf: (at: Date) => { readonly month: string; readonly day: string; readonly weekday: string };
  readonly sameDay: (one: Date, other: Date) => boolean;
}

export const capitalized = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

export function statusPageTimes(locale: CustomerLanguage, timeZone: string, now: Date): StatusPageTimes {
  const formatted = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat(TAGS[locale], { timeZone, ...options });
    return (at: Date): string => formatter.format(at).replace(/\s/gu, ' ');
  };
  const [clock, name, namedWithYear, shortMonth, weekdayAlone, dayAlone, weekday] = [
    formatted(CLOCKS[locale]), formatted({ month: 'long' }), formatted({ month: 'long', year: 'numeric' }), formatted({ month: 'short' }), formatted({ weekday: 'long' }), formatted({ day: 'numeric' }),
    formatted({ weekday: 'long', day: 'numeric', month: 'long' }),
  ];
  const monthNumber = (at: Date): number => {
    const wall = new Date(wallOf(timeZone, at.getTime()));
    return wall.getUTCFullYear() * MONTHS_OF_A_YEAR + wall.getUTCMonth();
  };
  const dayNumber = (at: Date): number => dayOfWall(wallOf(timeZone, at.getTime()));
  // A day of the calendar, which is no moment of any zone.
  const calendarDay = formatted({ day: 'numeric', month: 'short', timeZone: 'UTC' });
  const zone = new Intl.DateTimeFormat(TAGS[locale], { timeZone, timeZoneName: 'longGeneric' }).formatToParts(now).find(({ type }) => type === 'timeZoneName')?.value ?? timeZone;
  return {
    zone: zone === NOBODYS_ZONE ? 'UTC' : zone.replace(STANDARD, ''),
    clock: (at) => clock(at).replace(' ', '\u00a0'),
    shortDay: formatted({ day: 'numeric', month: 'short' }),
    daysAgo: (days) => calendarDay(new Date((dayNumber(now) - days) * MS_PER_DAY)),
    day: formatted({ day: 'numeric', month: 'long' }),
    weekday: (at) => (locale === 'es' ? weekday(at).replace(',', '') : weekday(at)),
    month: (at) => capitalized(monthNumber(now) - monthNumber(at) < MONTHS_OF_A_YEAR ? name(at) : namedWithYear(at)),
    leaf: (at) => ({ month: shortMonth(at).replace('.', '').toUpperCase(), day: dayAlone(at), weekday: weekdayAlone(at) }),
    sameDay: (one, other) => dayNumber(one) === dayNumber(other),
  };
}

/** «2 h 5 min», the same letters in both languages, as the panel says it; from a day on, days and hours. */
export function elapsedWords(milliseconds: number): string {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(minutes / 60);
  const parts: ReadonlyArray<readonly [number, string]> = hours >= 24 ? [[Math.floor(hours / 24), 'd'], [hours % 24, 'h']] : [[hours, 'h'], [minutes % 60, 'min']];
  const said = parts.filter(([count]) => count > 0).map(([count, unit]) => `${String(count)} ${unit}`);
  return said.length > 0 ? said.join(' ') : '0 min';
}
