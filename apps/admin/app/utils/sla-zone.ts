import { displayTimeZone, formatDateTime } from './format';

/** The place a zone names, as people say it: its last part, with spaces (`America/Santiago` → «Santiago», `America/Argentina/Buenos_Aires` → «Buenos Aires»). */
export const placeOfZone = (zone: string): string => (zone.split('/').at(-1) ?? zone).replaceAll('_', ' ');

/**
 * Whether a zone names no place: UTC under any of its names (`UTC`, `Etc/UTC`, `GMT`...) or a fixed offset of `Etc/`. Its last part is not a place, and for `Etc/GMT+3`
 * it even reads backwards (that zone is three hours behind UTC).
 */
const namesNoPlace = (zone: string): boolean => {
  const canonical = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  return canonical === 'UTC' || canonical.startsWith('Etc/');
};

/** The offset of a zone at a moment, as UTC writes it: «UTC», «UTC-3», «UTC+5:30». */
const offsetOfZone = (date: Date, zone: string): string => {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const offset = name.replace(/^GMT/, '');
  return /^([+-]0(:00)?)?$/.test(offset) ? 'UTC' : `UTC${offset}`;
};

const clock = (date: Date, locale: string, timeZone: string): string => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(date);
const day = (date: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(date);

/** The due moment in the product's zone, and how to say that zone: by its place («15:00 en Santiago») or, for a zone that names none, by its offset («15:00 UTC»). */
export type ProductZoneTime = { readonly kind: 'place'; readonly time: string; readonly place: string } | { readonly kind: 'offset'; readonly time: string; readonly offset: string };

/**
 * ADR-0102 §5.4: an SLA due moment as the product's calendar reads it, for the dual-time hint, when the agent's zone reads it differently («15:00 en Santiago»; with the date
 * when the day differs too). Nothing when the zones agree on that moment, the product's zone is unknown, or the moment cannot be read. Display only: the API computed the moment.
 */
export function productZoneTime(iso: string, locale: string, productZone: string | undefined, viewerZone: string = displayTimeZone()): ProductZoneTime | undefined {
  if (productZone === undefined || productZone === '') return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  try {
    const theirs = clock(date, locale, productZone);
    const sameDay = day(date, productZone) === day(date, viewerZone);
    if (sameDay && theirs === clock(date, locale, viewerZone)) return undefined;
    const time = sameDay ? theirs : formatDateTime(iso, locale, productZone);
    return namesNoPlace(productZone) ? { kind: 'offset', time, offset: offsetOfZone(date, productZone) } : { kind: 'place', time, place: placeOfZone(productZone) };
  } catch {
    return undefined; // a zone this browser does not know: no hint rather than a wrong one
  }
}
