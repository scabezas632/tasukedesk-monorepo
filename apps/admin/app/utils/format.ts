import { ref } from 'vue';

/**
 * ADR-0102 §5.4: the agent's time zone, which every date and time the panel shows follows (set from the preferences by `followAgentPreferences`); none, the browser's.
 * Display only: the SLA clocks keep the product's calendar. A ref, so what shows a date reads it again when it changes.
 */
const agentZone = ref<string | undefined>();

const isZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** Sets the zone the panel shows dates in; `null` (none chosen) or one this browser does not know is the browser's. */
export function setDisplayTimeZone(zone: string | null | undefined): void {
  agentZone.value = zone != null && isZone(zone) ? zone : undefined;
}

/** The zone the panel shows dates in: the agent's, else the browser's. */
export const displayTimeZone = (): string => agentZone.value ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The `timeZone` option of a format: the one given (tests, places that must not move), else the agent's, else none (the browser's). */
export function zoneOption(timeZone?: string): { timeZone?: string } {
  const zone = timeZone ?? agentZone.value;
  return zone === undefined ? {} : { timeZone: zone };
}

/** What is shown for a date that cannot be read: one malformed value must not take down the screen that shows it. */
export const UNKNOWN_DATE = '—';

/** A calendar date for the user's language ("31 oct 2026"), in the agent's zone. `timeZone` is only for tests and for places that must not move with the agent. */
export function formatDate(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', ...zoneOption(timeZone) })
    .format(date)
    .replace(/\./g, ''); // es-ES writes "oct." in some engines and "oct" in others: one spelling
}

/** A date and the minute of the day ("31 oct 2026, 09:05"), in the agent's time zone (else the browser's) unless one is given. */
export function formatDateTime(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...zoneOption(timeZone) }).format(date);
  return `${formatDate(iso, locale, timeZone)}, ${time}`;
}

/** A moment by its day when that is today or yesterday ("hoy, 13:48"), else the date and the minute. `now` is the clock of the panel. */
export function formatRecentDateTime(iso: string, now: number, locale: string, timeZone?: string): string {
  const written = formatDateTime(iso, locale, timeZone);
  if (written === UNKNOWN_DATE) return written;
  const days = [now, now - 24 * 60 * 60 * 1000].map((moment) => formatDate(new Date(moment).toISOString(), locale, timeZone)).indexOf(formatDate(iso, locale, timeZone));
  if (days === -1) return written;
  return `${new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day')}, ${written.slice(-5)}`;
}

/**
 * ADR-0139 §1.1: the due moment of an SLA badge as `DD-MM-YYYY HH:mm` (24 h), the same in every language, in the agent's time zone (else the browser's) unless one is given.
 */
export function formatNumericDateTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  const parts = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...zoneOption(timeZone) }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('day')}-${part('month')}-${part('year')} ${part('hour')}:${part('minute')}`;
}

/** The date line of the planner, in the user's language and without the year ("jueves, 8 de octubre"): the day the agent is working in. `now` is the clock of the panel. */
export function plannerDate(now: number, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', ...zoneOption(timeZone) }).format(new Date(now));
}

/** The day and the month without the year ("31 oct"), for a place with little room such as a row of the inbox. */
export function formatShortDate(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...zoneOption(timeZone) })
    .format(date)
    .replace(/\./g, '');
}

/** A day with its weekday ("sábado 2 de enero"), in the agent's time zone unless one is given: the day something is planned for. */
export function formatWeekday(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', ...zoneOption(timeZone) })
    .format(date)
    .replace(/, (?=\d)/, ' '); // engines write "sábado, 2 de enero": it is written as it is said
}
