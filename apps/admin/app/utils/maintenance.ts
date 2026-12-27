import type { Bulletin, BulletinSchedule } from '@tasuke/sdk';
import { closesBulletin, elapsedWords, scheduleOf, timeToday } from './bulletins';
import type { BulletinStage, MaintenanceWindow } from './bulletins';
import { dayBefore, dayOf, startOfDay } from './date-range';
import { formatDateTime, formatWeekday } from './format';

/** ADR-0173 §2: when a maintenance is, in words, and what its form cannot say. */

const DAY = 24 * 60 * 60 * 1000;

/** What a sentence takes from its screen: its translations, its language and the clock of the panel. */
export interface Saying {
  readonly t: (key: string, named: Record<string, unknown>) => string;
  readonly locale: string;
  readonly now: number;
}

const clock = (iso: string, locale: string): string => formatDateTime(iso, locale).slice(-5);

/** The first letter as a sentence starts. */
export const asSentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** «el sábado 2 de enero, 22:00», or «hoy, 22:00»: a moment inside a sentence. */
export function momentOn(iso: string, { t, locale, now }: Saying): string {
  const time = clock(iso, locale);
  return timeToday(iso, now, locale) === undefined ? t('shirase.bulletins.when.on', { day: formatWeekday(iso, locale), time }) : t('shirase.bulletins.when.today', { time });
}

/** «hasta las 23:30», with its day when that is not today. */
export function untilWords(iso: string, { t, locale, now }: Saying): string {
  const time = clock(iso, locale);
  return timeToday(iso, now, locale) === undefined ? t('shirase.bulletins.when.untilDate', { day: formatWeekday(iso, locale), time }) : t('shirase.bulletins.when.untilTime', { time });
}

/** «sábado 2 de enero, 22:00 a 23:30», the same words its customers read. It names the day of its end too when it takes a day or more. */
export function windowWords({ startsAt, endsAt }: Pick<BulletinSchedule, 'startsAt' | 'endsAt'>, { t, locale, now }: Saying): string {
  if (startsAt === null) return '';
  const day = timeToday(startsAt, now, locale) === undefined ? formatWeekday(startsAt, locale) : t('shirase.bulletins.when.thisDay', {});
  const from = clock(startsAt, locale);
  if (endsAt === null) return `${day}, ${from}`;
  const to = clock(endsAt, locale);
  return Date.parse(endsAt) - Date.parse(startsAt) < DAY
    ? t('shirase.bulletins.when.window', { day, from, to })
    : t('shirase.bulletins.when.windowOfDays', { day, from, until: formatWeekday(endsAt, locale), to });
}

/** «Mantención, sábado 2 de enero, 22:00 a 23:30»: a draft may not say when yet. */
export function maintenanceLine(schedule: BulletinSchedule | null, saying: Saying): string {
  const window = schedule === null ? '' : windowWords(schedule, saying);
  return window === '' ? saying.t('shirase.bulletins.detail.maintenancePlain', {}) : saying.t('shirase.bulletins.detail.maintenance', { window });
}

/** «1 h 30 min»; `undefined` without its two hours, or when they leave no time between them. */
export const windowLength = ({ startsAt, endsAt }: Pick<BulletinSchedule, 'startsAt' | 'endsAt'>): string | undefined =>
  startsAt === null || endsAt === null || endsAt <= startsAt ? undefined : elapsedWords(Date.parse(endsAt) - Date.parse(startsAt));

/** «Santiago», of `America/Santiago`. */
export const zoneCity = (timeZone: string): string => timeZone.slice(timeZone.lastIndexOf('/') + 1).replaceAll('_', ' ');

/** Which hour of an open maintenance came without its stage: no hour changes one, somebody says it. */
export function overdue({ stage, schedule }: { readonly stage: BulletinStage; readonly schedule: BulletinSchedule | null }, now: number): 'START' | 'END' | undefined {
  if (schedule === null || closesBulletin(stage)) return undefined;
  const came = (iso: string | null): boolean => iso !== null && Date.parse(iso) <= now;
  if (came(schedule.endsAt)) return 'END';
  return stage === 'SCHEDULED' && came(schedule.startsAt) ? 'START' : undefined;
}

/**
 * The day its customers see it from, when none has seen it by now, or by the moment it closed (ADR-0173 §2): from then on none will. One that was ever in progress was seen,
 * whatever day was chosen.
 */
export function unseenUntil({ schedule, updates, closedAt }: Pick<Bulletin, 'schedule' | 'updates' | 'closedAt'>, now: number): string | undefined {
  const from = schedule?.visibleFrom ?? null;
  if (from === null || updates.some(({ stage }) => stage === 'IN_PROGRESS')) return undefined;
  return Date.parse(from) > (closedAt === null ? now : Date.parse(closedAt)) ? from : undefined;
}

/** The days from today to a day, negative once it passed; `undefined` for a value that is not a day. */
export function daysUntil(day: string, now: number, timeZone: string): number | undefined {
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(at) ? undefined : Math.round((at - Date.parse(`${dayOf(now, timeZone)}T00:00:00Z`)) / DAY);
}

/** The day to offer when its customers will not see it at once: the one before it, or today when that passed. */
export function seenDayBefore(day: string, now: number, timeZone: string): string {
  const left = daysUntil(day, now, timeZone);
  if (left === undefined) return '';
  return left > 0 ? dayBefore(day) : dayOf(now, timeZone);
}

/** Whether the form gives a maintenance another end, to the minute it can say: the one it has may have passed, and stays. */
export const movesEnd = (window: MaintenanceWindow, schedule: BulletinSchedule | null, timeZone: string): boolean =>
  scheduleOf(window, timeZone).endsAt?.slice(0, 16) !== schedule?.endsAt?.slice(0, 16);

export type WindowProblems = Partial<Record<keyof MaintenanceWindow, 'required' | 'endsBefore' | 'past' | 'seenLate'>>;

/**
 * What is wrong with each field. A draft may say none of its hours, but a day without its hour, or the other way round, would be lost when it is saved. `whole`: every hour is
 * asked. `after`: the moment its end has to come after, for one about to be published or given another end.
 */
export function windowProblems(window: MaintenanceWindow, timeZone: string, { whole = false, after }: { whole?: boolean; after?: number } = {}): WindowProblems {
  const { day, from, to, endDay, seenDay } = window;
  const missing = (value: string): boolean => startOfDay(value, timeZone) === undefined;
  const asked = whole || day !== '' || from !== '' || to !== '' || endDay !== null;
  const problems: WindowProblems = {
    ...(asked && missing(day) && { day: 'required' }),
    ...(asked && from === '' && { from: 'required' }),
    ...(endDay !== null && missing(endDay) && { endDay: 'required' }),
    ...((whole || endDay !== null) && to === '' && { to: 'required' }),
    ...(seenDay !== null && missing(seenDay) && { seenDay: 'required' }),
  };
  // Instants written alike, so their order is that of their letters.
  const { startsAt, endsAt, visibleFrom } = scheduleOf(window, timeZone);
  if (startsAt !== null && endsAt !== null && endsAt <= startsAt) problems.endDay = 'endsBefore';
  else if (endsAt !== null && after !== undefined && Date.parse(endsAt) <= after) problems.to = 'past';
  if (startsAt !== null && visibleFrom !== null && visibleFrom > startsAt) problems.seenDay = 'seenLate';
  return problems;
}
