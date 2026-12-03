import type { ProductSla, UpdateProductSlaRequest } from '@tasuke/sdk';
import { problemCode } from './problem';

/**
 * The SLA of a product as its configuration form holds it (ADR-0058, ADR-0059): what the API reads becomes text fields, and the form becomes the request that replaces
 * the whole SLA. Targets are business time, typed as hours and minutes and sent as whole minutes. The panel checks only the shape the API takes (whole minutes from 1
 * to a year, `HH:MM` times, levels from 2); whether the calendar holds (a known zone, real times, no overlaps, some opening hours) is the API's to say.
 */
export const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** The fixed priorities of a ticket, most urgent first, as the API lists its targets. */
export const SLA_PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;
export type SlaPriority = (typeof SLA_PRIORITIES)[number];

/** ADR-0058 §8: no target is longer than a year of minutes. */
export const MAX_TARGET_MINUTES = 525_600;
const MAX_HOURS = MAX_TARGET_MINUTES / 60;

export interface DurationInput {
  hours: string;
  minutes: string;
}
export interface IntervalInput {
  start: string;
  end: string;
}
export type CustomerTargetsInput = Record<SlaPriority, { firstResponse: DurationInput; resolution: DurationInput }>;
export type LevelTargetsInput = Record<SlaPriority, { take: DurationInput; resolve: DurationInput }>;
export interface LevelRowInput {
  level: string;
  targets: LevelTargetsInput;
}
export interface SlaForm {
  enabled: boolean;
  pauseOnHold: boolean;
  /** ADR-0135 §1: whether the product measures the first response; kept as the API read it (on for a form built from nothing). */
  measureFirstResponse: boolean;
  /** ADR-0136 §5: the escalated teams that do not measure the time to take; kept as the API read it (none for a form built from nothing). */
  unmeasuredTakeTeamIds: string[];
  calendar: { timeZone: string; weeklySchedule: Record<Weekday, IntervalInput[]>; holidays: string[] };
  customerTargets: CustomerTargetsInput;
  defaultLevelTargets: LevelTargetsInput;
  levelTargets: LevelRowInput[];
}

/** Whole minutes as hours and minutes. */
export const durationOf = (minutes: number): DurationInput => ({ hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) });

const WHOLE = /^\d+$/;
/** The whole minutes of a typed target, or `undefined` when it is not one the API takes: whole hours, 0 to 59 minutes, from 1 minute to a year. An empty part is 0. */
export function minutesOf(duration: DurationInput): number | undefined {
  const hours = duration.hours.trim() === '' ? '0' : duration.hours.trim();
  const minutes = duration.minutes.trim() === '' ? '0' : duration.minutes.trim();
  if (!WHOLE.test(hours) || !WHOLE.test(minutes)) return undefined;
  const h = Number(hours);
  const m = Number(minutes);
  if (h > MAX_HOURS || m > 59) return undefined;
  const total = h * 60 + m;
  return total >= 1 && total <= MAX_TARGET_MINUTES ? total : undefined;
}

const levelTargetsInput = (targets: ProductSla['defaultLevelTargets']): LevelTargetsInput => {
  const row = (priority: SlaPriority) => ({ take: durationOf(targets[priority].takeMinutes), resolve: durationOf(targets[priority].resolveMinutes) });
  return { URGENT: row('URGENT'), HIGH: row('HIGH'), NORMAL: row('NORMAL'), LOW: row('LOW') };
};

/** The targets of an SLA policy (ADR-0060 §2): the customer's per priority and the escalation levels'. The default policy's are also those of `GET /v1/products/:id/sla`. */
export type SlaTargets = Pick<ProductSla, 'customerTargets' | 'defaultLevelTargets' | 'levelTargets'>;
/** The targets as the form holds them: text fields of hours and minutes. */
export type TargetsForm = Pick<SlaForm, 'customerTargets' | 'defaultLevelTargets' | 'levelTargets'>;

/** The fields of some targets the API read: a fresh copy, so editing them never changes the answer they came from. */
export function targetsForm(targets: SlaTargets): TargetsForm {
  const customer = (priority: SlaPriority) => ({ firstResponse: durationOf(targets.customerTargets[priority].firstResponseMinutes), resolution: durationOf(targets.customerTargets[priority].resolutionMinutes) });
  return {
    customerTargets: { URGENT: customer('URGENT'), HIGH: customer('HIGH'), NORMAL: customer('NORMAL'), LOW: customer('LOW') },
    defaultLevelTargets: levelTargetsInput(targets.defaultLevelTargets),
    levelTargets: targets.levelTargets.map((row) => ({ level: String(row.level), targets: levelTargetsInput(row.targets) })),
  };
}

/** The form of an SLA the API read: a fresh copy, so editing it never changes the answer it came from. */
export function slaForm(sla: ProductSla): SlaForm {
  const day = (weekday: Weekday): IntervalInput[] => sla.calendar.weeklySchedule[weekday].map(({ start, end }) => ({ start, end }));
  return {
    enabled: sla.enabled,
    pauseOnHold: sla.pauseOnHold,
    measureFirstResponse: sla.measureFirstResponse,
    unmeasuredTakeTeamIds: [...sla.unmeasuredTakeTeamIds],
    calendar: {
      timeZone: sla.calendar.timeZone,
      weeklySchedule: { MONDAY: day('MONDAY'), TUESDAY: day('TUESDAY'), WEDNESDAY: day('WEDNESDAY'), THURSDAY: day('THURSDAY'), FRIDAY: day('FRIDAY'), SATURDAY: day('SATURDAY'), SUNDAY: day('SUNDAY') },
      holidays: [...sla.calendar.holidays],
    },
    ...targetsForm(sla),
  };
}

const DAY_MINUTES = 24 * 60;
const minutesOfDay = (time: string): number | undefined => {
  const match = /^(\d{2}):(\d{2})$/.exec(time.trim());
  if (match === null) return undefined;
  const value = Number(match[1]) * 60 + Number(match[2]);
  return Number(match[2]) < 60 && value <= DAY_MINUTES ? value : undefined;
};
const timeOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The interval a weekday proposes when one is added: the usual hours on a closed day, else an hour after the latest end, for an hour, never past 24:00 (right at the
 * end when less than an hour is left). The API refuses an empty interval and one that starts at 24:00, so a day that already runs until 24:00 proposes none.
 */
export function nextInterval(intervals: readonly IntervalInput[]): IntervalInput | undefined {
  const ends = intervals.map((interval) => minutesOfDay(interval.end)).filter((end): end is number => end !== undefined);
  if (ends.length === 0) return { start: '09:00', end: '18:00' };
  const latest = Math.max(...ends);
  if (latest >= DAY_MINUTES) return undefined;
  const start = latest + 60 < DAY_MINUTES ? latest + 60 : latest;
  return { start: timeOf(start), end: timeOf(Math.min(start + 60, DAY_MINUTES)) };
}

/** A new row of level targets starts from the defaults, copied. */
export const levelRowOf = (level: number, defaults: LevelTargetsInput): LevelRowInput => ({
  level: String(level),
  targets: Object.fromEntries(SLA_PRIORITIES.map((priority) => [priority, { take: { ...defaults[priority].take }, resolve: { ...defaults[priority].resolve } }])) as LevelTargetsInput,
});

/** The level a new row suggests: the one after the highest typed, from 2. */
export function nextLevel(rows: ReadonlyArray<{ readonly level: string }>): number {
  const levels = rows.map((row) => Number(row.level)).filter((level) => Number.isInteger(level) && level >= 2);
  return levels.length === 0 ? 2 : Math.max(...levels) + 1;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The holidays with one more date, in order and once; anything that is not a calendar date (`YYYY-MM-DD`) is not added. */
export function addHoliday(holidays: readonly string[], date: string): string[] {
  if (!DATE.test(date) || holidays.includes(date)) return [...holidays];
  return [...holidays, date].sort();
}

/** Where an error is said: a section of the form (`timeZone`, `weeklySchedule`, ...) or one of its fields (`customerTargets.URGENT.firstResponse`). The value is an i18n key. */
export type SlaErrors = Readonly<Record<string, string>>;

const TIME = /^\d{2}:\d{2}$/;

/** The targets of the fields, adding to `errors` (an i18n key per field) every value whose shape the API would refuse. */
function targetsOf(form: TargetsForm, errors: Record<string, string>): SlaTargets {
  const minutes = (path: string, duration: DurationInput): number => {
    const value = minutesOf(duration);
    if (value === undefined) errors[path] = 'config.sla.durationInvalid';
    return value ?? 0;
  };
  const levelTargets = (path: string, targets: LevelTargetsInput) => {
    const row = (priority: SlaPriority) => ({ takeMinutes: minutes(`${path}.${priority}.take`, targets[priority].take), resolveMinutes: minutes(`${path}.${priority}.resolve`, targets[priority].resolve) });
    return { URGENT: row('URGENT'), HIGH: row('HIGH'), NORMAL: row('NORMAL'), LOW: row('LOW') };
  };
  const customer = (priority: SlaPriority) => ({
    firstResponseMinutes: minutes(`customerTargets.${priority}.firstResponse`, form.customerTargets[priority].firstResponse),
    resolutionMinutes: minutes(`customerTargets.${priority}.resolution`, form.customerTargets[priority].resolution),
  });
  return {
    customerTargets: { URGENT: customer('URGENT'), HIGH: customer('HIGH'), NORMAL: customer('NORMAL'), LOW: customer('LOW') },
    defaultLevelTargets: levelTargets('defaultLevelTargets', form.defaultLevelTargets),
    levelTargets: form.levelTargets.map((row, index) => {
      const typed = row.level.trim();
      const level = WHOLE.test(typed) ? Number(typed) : Number.NaN;
      if (!(level >= 2)) errors[`levelTargets.${String(index)}.level`] = 'config.sla.levelInvalid';
      return { level, targets: levelTargets(`levelTargets.${String(index)}`, row.targets) };
    }),
  };
}

/** The targets of a policy form, or the fields whose shape the API would refuse. */
export function targetsRequest(form: TargetsForm): { readonly ok: true; readonly targets: SlaTargets } | { readonly ok: false; readonly errors: SlaErrors } {
  const errors: Record<string, string> = {};
  const targets = targetsOf(form, errors);
  return Object.keys(errors).length === 0 ? { ok: true, targets } : { ok: false, errors };
}

/** The request that replaces the whole SLA, or the fields whose shape the API would refuse. Every weekday is sent; a closed one is an empty list. */
export function slaRequest(form: SlaForm): { readonly ok: true; readonly request: UpdateProductSlaRequest } | { readonly ok: false; readonly errors: SlaErrors } {
  const errors: Record<string, string> = {};
  const day = (weekday: Weekday) => {
    const intervals = form.calendar.weeklySchedule[weekday].map(({ start, end }) => ({ start: start.trim(), end: end.trim() }));
    if (intervals.some(({ start, end }) => !TIME.test(start) || !TIME.test(end))) errors[`weeklySchedule.${weekday}`] = 'config.sla.timeInvalid';
    return intervals;
  };

  const timeZone = form.calendar.timeZone.trim();
  if (timeZone === '') errors.timeZone = 'config.sla.timeZoneRequired';
  const request: UpdateProductSlaRequest = {
    enabled: form.enabled,
    pauseOnHold: form.pauseOnHold,
    measureFirstResponse: form.measureFirstResponse,
    unmeasuredTakeTeamIds: [...form.unmeasuredTakeTeamIds],
    calendar: {
      timeZone,
      weeklySchedule: { MONDAY: day('MONDAY'), TUESDAY: day('TUESDAY'), WEDNESDAY: day('WEDNESDAY'), THURSDAY: day('THURSDAY'), FRIDAY: day('FRIDAY'), SATURDAY: day('SATURDAY'), SUNDAY: day('SUNDAY') },
      holidays: [...form.calendar.holidays],
    },
    ...targetsOf(form, errors),
  };
  return Object.keys(errors).length === 0 ? { ok: true, request } : { ok: false, errors };
}

/** The sections of the form a refusal of the API can name. */
export const SLA_SECTIONS = ['timeZone', 'weeklySchedule', 'holidays', 'customerTargets', 'defaultLevelTargets', 'levelTargets', 'unmeasuredTakeTeamIds'] as const;
export type SlaSection = (typeof SLA_SECTIONS)[number];

const CALENDAR_PROBLEMS = { UNKNOWN_TIME_ZONE: 'timeZone', INVALID_TIME: 'weeklySchedule', EMPTY_INTERVAL: 'weeklySchedule', OVERLAPPING_INTERVALS: 'weeklySchedule', NO_OPENING_HOURS: 'weeklySchedule', INVALID_HOLIDAY: 'holidays' } as const satisfies Record<string, SlaSection>;
const TARGET_PROBLEMS = { customerTargets: ['INVALID_TARGET'], defaultLevelTargets: ['INVALID_TARGET'], levelTargets: ['INVALID_TARGET', 'INVALID_LEVEL', 'DUPLICATE_LEVEL', 'TOO_MANY_LEVELS'], unmeasuredTakeTeamIds: ['INVALID_TEAM'] } as const;
/** The kinds of problem an INVALID_SLA_SETTINGS refusal names; each has its own words in `config.sla.problem`. */
export type SlaProblem = keyof typeof CALENDAR_PROBLEMS | (typeof TARGET_PROBLEMS)[keyof typeof TARGET_PROBLEMS][number];

export interface SlaRefusal {
  readonly code: string;
  readonly section?: SlaSection;
  readonly problem?: SlaProblem;
}

const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);
/** The Problem Details the BFF forwarded: `$fetch` puts it at `error.data.data` (or `error.data`, when the error already is the problem). */
const problemOf = (error: unknown): Record<string, unknown> | undefined => {
  const body = record(record(error)?.data);
  return record(body?.data) ?? body;
};

/**
 * The section and problem an INVALID_SLA_SETTINGS refusal names: the `field` and `reason` members of the problem (ADR-0014), which the BFF forwards as they are.
 * Only a field and a problem that belong together name a section; members that name anything else name none. An answer without the members (an API older than
 * them) is read from its `detail`, a fixed sentence (`Invalid SLA settings: calendar (INVALID_HOLIDAY)`): only that exact sentence counts.
 */
const INVALID_SETTINGS = /^Invalid SLA settings: (calendar|customerTargets|defaultLevelTargets|levelTargets|unmeasuredTakeTeamIds) \(([A-Z_]+)\)$/;
function namedSection(field: unknown, problem: unknown): Pick<SlaRefusal, 'section' | 'problem'> {
  if (typeof field !== 'string' || typeof problem !== 'string') return {};
  if (field === 'calendar') return Object.hasOwn(CALENDAR_PROBLEMS, problem) ? { section: CALENDAR_PROBLEMS[problem as keyof typeof CALENDAR_PROBLEMS], problem: problem as SlaProblem } : {};
  if (!Object.hasOwn(TARGET_PROBLEMS, field)) return {};
  return (TARGET_PROBLEMS[field as keyof typeof TARGET_PROBLEMS] as readonly string[]).includes(problem) ? { section: field as SlaSection, problem: problem as SlaProblem } : {};
}
function invalidSettings(problem: Record<string, unknown> | undefined): Pick<SlaRefusal, 'section' | 'problem'> {
  if (problem?.field !== undefined) return namedSection(problem.field, problem.reason);
  const match = typeof problem?.detail === 'string' ? INVALID_SETTINGS.exec(problem.detail) : null;
  return match === null ? {} : namedSection(match[1], match[2]);
}

const POINTERS: ReadonlyArray<readonly [RegExp, SlaSection]> = [
  [/^#?\/calendar\/timeZone(\/|$)/, 'timeZone'],
  [/^#?\/calendar\/weeklySchedule(\/|$)/, 'weeklySchedule'],
  [/^#?\/calendar\/holidays(\/|$)/, 'holidays'],
  [/^#?\/customerTargets(\/|$)/, 'customerTargets'],
  [/^#?\/defaultLevelTargets(\/|$)/, 'defaultLevelTargets'],
  [/^#?\/levelTargets(\/|$)/, 'levelTargets'],
  [/^#?\/unmeasuredTakeTeamIds(\/|$)/, 'unmeasuredTakeTeamIds'],
];
/** A malformed value (VALIDATION_FAILED) is said on the section of the first pointer the form has. */
function malformedSection(errors: unknown): Pick<SlaRefusal, 'section'> {
  const pointers = (Array.isArray(errors) ? errors : []).map((item) => record(item)?.pointer).filter((pointer): pointer is string => typeof pointer === 'string');
  for (const pointer of pointers) {
    const section = POINTERS.find(([pattern]) => pattern.test(pointer))?.[1];
    if (section !== undefined) return { section };
  }
  return {};
}

/** What a failed save says: its code, and the section of the form it belongs to when the API names one. */
export function slaRefusal(error: unknown): SlaRefusal {
  const code = problemCode(error);
  const problem = problemOf(error);
  if (code === 'INVALID_SLA_SETTINGS') return { code, ...invalidSettings(problem) };
  if (code === 'VALIDATION_FAILED') return { code, ...malformedSection(problem?.errors) };
  return { code };
}

/** The words of a refusal next to the section it names. */
export const sectionMessageKey = (refusal: SlaRefusal): string => (refusal.problem === undefined ? 'config.sla.problem.INVALID_VALUE' : `config.sla.problem.${refusal.problem}`);

export type SlaSaveOutcome = { readonly ok: true } | ({ readonly ok: false } & SlaRefusal);

/** Replaces the whole SLA of the product through the BFF. A refusal is an answer, never a rejection. */
export async function saveSla(api: (url: string, options: { method: string; body: unknown }) => Promise<unknown>, productId: string, request: UpdateProductSlaRequest): Promise<SlaSaveOutcome> {
  try {
    await api(`/api/products/${encodeURIComponent(productId)}/sla`, { method: 'PUT', body: request });
    return { ok: true };
  } catch (error) {
    return { ok: false, ...slaRefusal(error) };
  }
}

export type { ProductSla, UpdateProductSlaRequest };
