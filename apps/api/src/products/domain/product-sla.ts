import { BusinessCalendar, WEEKDAYS } from '../../shared/kernel/business-calendar.js';
import type { BusinessCalendarProblem, LocalInterval, Weekday } from '../../shared/kernel/business-calendar.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidSlaSettingsError } from './product.errors.js';

/** The fixed priorities of a ticket (ADR-0020), most urgent first; the SLA has targets for each (ADR-0019). Mirrors ticketing's set (contracts test the wire). */
export const SLA_PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;
export type SlaPriority = (typeof SLA_PRIORITIES)[number];

/** ADR-0058 §1: the customer's targets on a ticket, in business minutes. */
export interface CustomerSlaTarget {
  readonly firstResponseMinutes: number;
  readonly resolutionMinutes: number;
}

/** ADR-0058 §6: the targets of an escalation at a level, in business minutes: to take it (`PENDING → IN_PROGRESS`) and to resolve it. */
export interface LevelSlaTarget {
  readonly takeMinutes: number;
  readonly resolveMinutes: number;
}

export type CustomerSlaTargets = Readonly<Record<SlaPriority, CustomerSlaTarget>>;
export type LevelSlaTargets = Readonly<Record<SlaPriority, LevelSlaTarget>>;

/** The targets of one level (2 or more) that differ from the default. */
export interface LevelSlaTargetsRow {
  readonly level: number;
  readonly targets: LevelSlaTargets;
}

/** ADR-0058 §2: the calendar as stored, normalized by `BusinessCalendar.create` (every weekday, intervals in order, holidays sorted once). */
export interface SlaCalendarSettings {
  readonly timeZone: string;
  readonly weeklySchedule: Readonly<Partial<Record<Weekday, readonly LocalInterval[]>>>;
  readonly holidays: readonly string[];
}

/** The SLA of a product (ADR-0058): whether its clocks run, the ON_HOLD pause (§3), the calendar (§2), the customer's targets (§1) and the level targets (§6). */
export interface ProductSlaSettings {
  readonly enabled: boolean;
  /** ADR-0058 §3: whether a status of category ON_HOLD pauses the customer's clock. Off by default. */
  readonly pauseOnHold: boolean;
  /**
   * ADR-0135 §1: whether the customer's first-response clock runs. On by default, and for a product stored without it. Product-level, like the calendar and
   * the pause (not part of a policy's targets): the first-response targets of every policy stay stored and validated whatever it says.
   */
  readonly measureFirstResponse: boolean;
  /**
   * ADR-0136 §1: the escalated teams of the product (level 2 or more) that do not measure the time to take, by team id, unique and sorted. Empty by default, and
   * for a product stored without it. Product-level like the calendar: the take targets of every policy stay stored and validated. The use case checks that each
   * is a team of the product that is not its help desk; one that stops being an escalated team has no effect and goes out with the next save (§5).
   */
  readonly unmeasuredTakeTeamIds: readonly string[];
  readonly calendar: SlaCalendarSettings;
  readonly customerTargets: CustomerSlaTargets;
  /** The targets of every level from 2 that has no row of its own (ADR-0058 §8: the same for every level). */
  readonly defaultLevelTargets: LevelSlaTargets;
  /** Rows for the levels that differ from the default, in level order, one per level. */
  readonly levelTargets: readonly LevelSlaTargetsRow[];
}

/**
 * ADR-0059 §3: how many replaced calendars a product keeps. Running clocks are rebased by a background task within seconds of each change, after which they
 * no longer need the calendars before it; this many changes in a row before a clock is rebased is far beyond any real use. Time before the oldest one kept
 * would count with that oldest calendar.
 */
export const MAX_CALENDAR_HISTORY = 20;

/** A calendar a change replaced, and the instant it stopped being in force. */
export interface SlaCalendarPeriod {
  readonly calendar: SlaCalendarSettings;
  readonly until: Date;
}

/**
 * ADR-0059: what the clocks need to know of the SLA's history. `enabledAt` is the instant of the last activation (null while off, and for a product stored before
 * it): only tickets created since get clocks (§1). `calendarHistory` holds the calendars the last changes replaced, oldest first, each with the instant it
 * stopped being in force: elapsed time is always business time of the calendar in force when it elapsed, and only the time still to run takes the new one
 * (§3). Kept apart from the settings a PRODUCT_ADMIN sends.
 */
export interface SlaTimeline {
  readonly enabledAt: Date | null;
  readonly calendarHistory: readonly SlaCalendarPeriod[];
}

export const NO_SLA_TIMELINE: SlaTimeline = Object.freeze({ enabledAt: null, calendarHistory: Object.freeze([]) });

/** The timeline after `next` replaced `current` at `now` (ADR-0059 §1, §3); `hadCalendar` is false for a product that never stored its SLA (no clock ran on its placeholder). */
export function nextSlaTimeline(timeline: SlaTimeline, current: ProductSlaSettings, next: ProductSlaSettings, hadCalendar: boolean, now: Date): SlaTimeline {
  const enabledAt = !next.enabled ? null : current.enabled ? timeline.enabledAt : new Date(now);
  const calendarChanged = hadCalendar && JSON.stringify(current.calendar) !== JSON.stringify(next.calendar);
  const calendarHistory = calendarChanged ? [...timeline.calendarHistory, { calendar: copySlaSettings(current).calendar, until: new Date(now) }].slice(-MAX_CALENDAR_HISTORY) : timeline.calendarHistory;
  return copySlaTimeline({ enabledAt, calendarHistory });
}

export function copySlaTimeline(timeline: SlaTimeline): SlaTimeline {
  const calendarOfPeriod = (calendar: SlaCalendarSettings): SlaCalendarSettings => copySlaSettings({ ...unconfiguredSlaSettings(), calendar }).calendar;
  return {
    enabledAt: timeline.enabledAt === null ? null : new Date(timeline.enabledAt),
    calendarHistory: (timeline.calendarHistory ?? []).map((period) => ({ calendar: calendarOfPeriod(period.calendar), until: new Date(period.until) })),
  };
}

/** ADR-0058 §8, in business minutes (a business day is 9 hours of the default calendar). */
export const DEFAULT_CUSTOMER_SLA_TARGETS: CustomerSlaTargets = Object.freeze({
  URGENT: Object.freeze({ firstResponseMinutes: 60, resolutionMinutes: 480 }),
  HIGH: Object.freeze({ firstResponseMinutes: 240, resolutionMinutes: 1080 }),
  NORMAL: Object.freeze({ firstResponseMinutes: 480, resolutionMinutes: 1620 }),
  LOW: Object.freeze({ firstResponseMinutes: 1080, resolutionMinutes: 2700 }),
});

/** ADR-0058 §8, the same for every level from 2, in business minutes. */
export const DEFAULT_LEVEL_SLA_TARGETS: LevelSlaTargets = Object.freeze({
  URGENT: Object.freeze({ takeMinutes: 30, resolveMinutes: 240 }),
  HIGH: Object.freeze({ takeMinutes: 120, resolveMinutes: 540 }),
  NORMAL: Object.freeze({ takeMinutes: 240, resolveMinutes: 1080 }),
  LOW: Object.freeze({ takeMinutes: 540, resolveMinutes: 2160 }),
});

/** The first level an escalation can reach (ADR-0019): level 1 is the help desk, which has the customer's targets. */
export const FIRST_ESCALATION_LEVEL = 2;
/** A year of minutes: no target is longer, so a clock never walks an unbounded calendar. */
export const MAX_SLA_TARGET_MINUTES = 525_600;
/** More level rows than any support chain has; it bounds the stored document. */
export const MAX_LEVEL_TARGET_ROWS = 20;
/**
 * The zone shown for a product that never stored its SLA (created before ADR-0058): a placeholder only, since such a product has its SLA off and no clock
 * runs on it. A product created since then has the zone its creator chose (required).
 */
export const UNCONFIGURED_SLA_TIME_ZONE = 'UTC';

type Field = InvalidSlaSettingsError['field'];

/**
 * ADR-0058 §2: the calendar's zone is an IANA name (`America/Santiago`, `UTC`, `Etc/GMT+3`), which starts with a letter. The runtime also accepts fixed offsets
 * (`+03:00`), which have no daylight saving rules of a place: the products context refuses them as an unknown zone.
 */
const isIanaName = (timeZone: string): boolean => /^[A-Za-z]/.test(timeZone);

/** The defaults of ADR-0058 §8 in `timeZone`, on or off; an unknown zone is the calendar's problem. */
export function defaultSlaSettings(timeZone: string, enabled: boolean): Result<ProductSlaSettings, BusinessCalendarProblem> {
  if (!isIanaName(timeZone)) return Err('UNKNOWN_TIME_ZONE');
  const calendar = BusinessCalendar.defaultIn(timeZone);
  if (calendar.isErr()) return calendar;
  return Ok({
    enabled,
    pauseOnHold: false,
    measureFirstResponse: true,
    unmeasuredTakeTeamIds: [],
    calendar: storedCalendar(calendar.unwrap()),
    customerTargets: copyCustomerTargets(DEFAULT_CUSTOMER_SLA_TARGETS),
    defaultLevelTargets: copyLevelTargets(DEFAULT_LEVEL_SLA_TARGETS),
    levelTargets: [],
  });
}

/** The SLA of a product that never stored one: the defaults, OFF, over the placeholder zone. */
export function unconfiguredSlaSettings(): ProductSlaSettings {
  const settings = defaultSlaSettings(UNCONFIGURED_SLA_TIME_ZONE, false);
  if (settings.isErr()) throw new Error('The placeholder SLA zone is not a known zone');
  return settings.unwrap();
}

/**
 * Validates and normalizes what a PRODUCT_ADMIN configures (ADR-0058 §8): the calendar through `BusinessCalendar.create` (an IANA zone, never a fixed offset), every target a whole number of
 * business minutes from 1 to a year, level rows for levels from 2, each level once. All or nothing. The error names a field and a kind, never a value.
 */
export function parseSlaSettings(input: ProductSlaSettings): Result<ProductSlaSettings, InvalidSlaSettingsError> {
  if (!isIanaName(input.calendar.timeZone)) return Err(new InvalidSlaSettingsError('calendar', 'UNKNOWN_TIME_ZONE'));
  const calendar = BusinessCalendar.create(input.calendar);
  if (calendar.isErr()) return Err(new InvalidSlaSettingsError('calendar', calendar.unwrapErr()));
  const targets = parseSlaTargets(input);
  if (targets.isErr()) return targets;
  return Ok({ enabled: input.enabled, pauseOnHold: input.pauseOnHold, measureFirstResponse: input.measureFirstResponse !== false, unmeasuredTakeTeamIds: uniqueSortedIds(input.unmeasuredTakeTeamIds), calendar: storedCalendar(calendar.unwrap()), ...targets.unwrap() });
}

/** The targets of an SLA (ADR-0058 §1, §6), the part a policy of ADR-0060 owns. */
export interface SlaTargets {
  readonly customerTargets: CustomerSlaTargets;
  readonly defaultLevelTargets: LevelSlaTargets;
  readonly levelTargets: readonly LevelSlaTargetsRow[];
}

/** Validates and normalizes targets (ADR-0058 §8): whole business minutes from 1 to a year, level rows for levels from 2, each once, in level order. All or nothing. */
export function parseSlaTargets(input: SlaTargets): Result<SlaTargets, InvalidSlaSettingsError> {
  const customerTargets = parseTargets(input.customerTargets, 'customerTargets', isCustomerTarget, copyCustomerTarget);
  if (customerTargets.isErr()) return customerTargets;
  const defaultLevelTargets = parseTargets(input.defaultLevelTargets, 'defaultLevelTargets', isLevelTarget, copyLevelTarget);
  if (defaultLevelTargets.isErr()) return defaultLevelTargets;
  const levelTargets = parseLevelRows(input.levelTargets ?? []);
  if (levelTargets.isErr()) return levelTargets;
  return Ok({ customerTargets: customerTargets.unwrap(), defaultLevelTargets: defaultLevelTargets.unwrap(), levelTargets: levelTargets.unwrap() });
}

/** A deep copy of the targets alone, in the order the settings keep them. */
export function copySlaTargets(targets: SlaTargets): SlaTargets {
  return {
    customerTargets: copyCustomerTargets(targets.customerTargets),
    defaultLevelTargets: copyLevelTargets(targets.defaultLevelTargets),
    levelTargets: targets.levelTargets.map((row) => ({ level: row.level, targets: copyLevelTargets(row.targets) })),
  };
}

/** The targets of an escalation at `level`: its row, else the default; `undefined` for the help desk level, which has the customer's targets. */
export function levelTargetsAt(settings: ProductSlaSettings, level: number): LevelSlaTargets | undefined {
  if (!Number.isSafeInteger(level) || level < FIRST_ESCALATION_LEVEL) return undefined;
  return settings.levelTargets.find((row) => row.level === level)?.targets ?? settings.defaultLevelTargets;
}

/** The business calendar of stored settings. They were validated before they were stored, so a refusal here is storage that is not what we wrote. */
export function calendarOf(settings: ProductSlaSettings): BusinessCalendar {
  const calendar = BusinessCalendar.create(settings.calendar);
  if (calendar.isErr()) throw new Error(`A stored SLA calendar is not valid: ${calendar.unwrapErr()}`);
  return calendar.unwrap();
}

/** ADR-0136 §5: the team ids once each and in one order, so equal lists are the same text; a document stored without the list reads as empty. */
export function uniqueSortedIds(ids: readonly string[] | undefined): readonly string[] {
  return [...new Set(ids ?? [])].sort();
}

/** A deep copy: the settings are plain data, so a copy shares nothing with the aggregate's state. */
export function copySlaSettings(settings: ProductSlaSettings): ProductSlaSettings {
  return {
    enabled: settings.enabled,
    pauseOnHold: settings.pauseOnHold,
    measureFirstResponse: settings.measureFirstResponse !== false, // ADR-0135 §1: a document stored without it measures it (no migration)
    unmeasuredTakeTeamIds: uniqueSortedIds(settings.unmeasuredTakeTeamIds), // ADR-0136 §5: a document stored without it has none (no migration)
    calendar: {
      timeZone: settings.calendar.timeZone,
      weeklySchedule: Object.fromEntries(Object.entries(settings.calendar.weeklySchedule).map(([day, intervals]) => [day, (intervals ?? []).map((i) => ({ start: i.start, end: i.end }))])),
      holidays: [...settings.calendar.holidays],
    },
    customerTargets: copyCustomerTargets(settings.customerTargets),
    defaultLevelTargets: copyLevelTargets(settings.defaultLevelTargets),
    levelTargets: settings.levelTargets.map((row) => ({ level: row.level, targets: copyLevelTargets(row.targets) })),
  };
}

function storedCalendar(calendar: BusinessCalendar): SlaCalendarSettings {
  return {
    timeZone: calendar.timeZone,
    weeklySchedule: Object.fromEntries(WEEKDAYS.map((day) => [day, calendar.weeklySchedule[day].map((i) => ({ start: i.start, end: i.end }))])),
    holidays: [...calendar.holidays],
  };
}

const isMinutes = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_SLA_TARGET_MINUTES;
const isCustomerTarget = (t: CustomerSlaTarget | undefined): boolean => t !== undefined && isMinutes(t.firstResponseMinutes) && isMinutes(t.resolutionMinutes);
const isLevelTarget = (t: LevelSlaTarget | undefined): boolean => t !== undefined && isMinutes(t.takeMinutes) && isMinutes(t.resolveMinutes);
const copyCustomerTarget = (t: CustomerSlaTarget): CustomerSlaTarget => ({ firstResponseMinutes: t.firstResponseMinutes, resolutionMinutes: t.resolutionMinutes });
const copyLevelTarget = (t: LevelSlaTarget): LevelSlaTarget => ({ takeMinutes: t.takeMinutes, resolveMinutes: t.resolveMinutes });
const copyCustomerTargets = (targets: CustomerSlaTargets): CustomerSlaTargets => recordOf((p) => copyCustomerTarget(targets[p]));
const copyLevelTargets = (targets: LevelSlaTargets): LevelSlaTargets => recordOf((p) => copyLevelTarget(targets[p]));
const recordOf = <T>(make: (priority: SlaPriority) => T): Record<SlaPriority, T> => Object.fromEntries(SLA_PRIORITIES.map((p) => [p, make(p)])) as Record<SlaPriority, T>;

function parseTargets<T>(
  targets: Readonly<Record<SlaPriority, T>> | undefined,
  field: Field,
  isValid: (target: T | undefined) => boolean,
  copy: (target: T) => T,
): Result<Readonly<Record<SlaPriority, T>>, InvalidSlaSettingsError> {
  if (targets === undefined || targets === null || !SLA_PRIORITIES.every((p) => isValid(targets[p]))) return Err(new InvalidSlaSettingsError(field, 'INVALID_TARGET'));
  return Ok(recordOf((p) => copy(targets[p])));
}

function parseLevelRows(rows: readonly LevelSlaTargetsRow[]): Result<readonly LevelSlaTargetsRow[], InvalidSlaSettingsError> {
  if (rows.length > MAX_LEVEL_TARGET_ROWS) return Err(new InvalidSlaSettingsError('levelTargets', 'TOO_MANY_LEVELS'));
  const seen = new Set<number>();
  const parsed: LevelSlaTargetsRow[] = [];
  for (const row of rows) {
    if (!Number.isSafeInteger(row.level) || row.level < FIRST_ESCALATION_LEVEL) return Err(new InvalidSlaSettingsError('levelTargets', 'INVALID_LEVEL'));
    if (seen.has(row.level)) return Err(new InvalidSlaSettingsError('levelTargets', 'DUPLICATE_LEVEL'));
    seen.add(row.level);
    const targets = parseTargets(row.targets, 'levelTargets', isLevelTarget, copyLevelTarget);
    if (targets.isErr()) return targets;
    parsed.push({ level: row.level, targets: targets.unwrap() });
  }
  return Ok(parsed.sort((a, b) => a.level - b.level));
}
