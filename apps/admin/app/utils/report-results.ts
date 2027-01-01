import type { ReportCardResult, ReportFigures, ReportKey } from '@tasuke/sdk';
import { formatDuration, NO_DURATION } from './durations';

/** ADR-0192: the words of the result of a card, the same for its chart, its table and its file. The API answers ids, days and figures; the names of closed sets are the panel's. */
export type ReportMeasure = ReportCardResult['measure'];
export type ReportGroupingOfResult = ReportCardResult['groupings'][number];
export type ReportDimension = ReportGroupingOfResult['by'];
/** How many, how many at an instant (which never adds up over time), how long, or which part met its target. */
export type ReportMeasureKind = 'COUNT' | 'STOCK' | 'DURATION' | 'RATIO';
export type ReportSubject = 'TICKETS' | 'ESCALATIONS' | 'REQUESTS';

export interface ReportWords {
  readonly t: (key: string, params?: Record<string, unknown>) => string;
  readonly locale: string;
}

/** A figure somebody pressed: the group its tickets are asked by (none, the whole card), what it is of and what it said. */
export interface ReportOpened {
  readonly group?: string;
  readonly about: string;
  readonly figure: string;
}

/** Every measure of the API, with what it counts and how it is read, in the order the editor offers them. */
export const REPORT_MEASURES: Readonly<Record<ReportMeasure, { readonly subject: ReportSubject; readonly kind: ReportMeasureKind }>> = {
  TICKETS_CREATED: { subject: 'TICKETS', kind: 'COUNT' },
  TICKETS_RESOLVED: { subject: 'TICKETS', kind: 'COUNT' },
  TICKETS_REOPENED: { subject: 'TICKETS', kind: 'COUNT' },
  TICKETS_OPEN: { subject: 'TICKETS', kind: 'STOCK' },
  FIRST_RESPONSE_TIME: { subject: 'TICKETS', kind: 'DURATION' },
  RESOLUTION_TIME: { subject: 'TICKETS', kind: 'DURATION' },
  TIME_IN_STATUS: { subject: 'TICKETS', kind: 'DURATION' },
  FIRST_RESPONSE_SLA: { subject: 'TICKETS', kind: 'RATIO' },
  RESOLUTION_SLA: { subject: 'TICKETS', kind: 'RATIO' },
  ESCALATIONS_OPENED: { subject: 'ESCALATIONS', kind: 'COUNT' },
  ESCALATIONS_RESOLVED: { subject: 'ESCALATIONS', kind: 'COUNT' },
  ESCALATIONS_RETURNED: { subject: 'ESCALATIONS', kind: 'COUNT' },
  ESCALATION_RESOLUTION_TIME: { subject: 'ESCALATIONS', kind: 'DURATION' },
  REQUESTS_SENT: { subject: 'REQUESTS', kind: 'COUNT' },
  REQUESTS_RECEIVED: { subject: 'REQUESTS', kind: 'COUNT' },
  REQUEST_WAITING_TIME: { subject: 'REQUESTS', kind: 'DURATION' },
};
export const kindOf = (measure: ReportMeasure): ReportMeasureKind => REPORT_MEASURES[measure].kind;

const intlOf = (locale: string): string => (locale === 'es' ? 'es-CL' : locale);
export const numberText = (value: number, { locale }: ReportWords, digits = 0): string => new Intl.NumberFormat(intlOf(locale), { maximumFractionDigits: digits }).format(value);

/** A day of the product (`YYYY-MM-DD`) in words. It is a day and not an instant, so it is read and written in UTC: no zone of the browser moves it. */
export function dayText(day: string, { locale }: ReportWords, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).formatToParts(new Date(`${day}T00:00:00.000Z`)).map(({ type, value }) => (type === 'month' ? value.replace('.', '') : value)).join('').replaceAll(' de ', ' ');
}

/** The days a result is of, both included: «1 dic 2026 – 31 dic 2026». */
export const periodText = ({ from, to }: Pick<ReportCardResult, 'from' | 'to'>, words: ReportWords): string => {
  const whole = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  return from === to ? dayText(from, words, whole) : `${dayText(from, words, whole)} – ${dayText(to, words, whole)}`;
};

const CLOSED_SETS: Partial<Record<ReportDimension, string>> = { PRIORITY: 'tickets.priority', STATUS_CATEGORY: 'tickets.category', SOURCE: 'tickets.source' };
/** What a ticket that moved to another product leaves behind: its status, topic, tags and fields are of the product it went to, or of the one it came from. */
const OF_THE_PRODUCT: ReadonlySet<ReportDimension> = new Set(['STATUS', 'TOPIC', 'TAG', 'CUSTOM_FIELD']);

/** A group in words. One the API could not name says so: an id is never shown. */
export function keyName({ kind, value, name }: ReportKey, grouping: ReportGroupingOfResult, words: ReportWords): string {
  const { t } = words;
  if (kind === 'OTHERS') return t('analytics.dashboards.key.others');
  if (kind === 'NONE' || value === null) return t(`analytics.dashboards.key.none.${grouping.by}`);
  if (grouping.by === 'TIME') {
    if (grouping.step === 'MONTH') return dayText(value, words, { month: 'short', year: 'numeric' });
    return grouping.step === 'WEEK' ? t('analytics.dashboards.key.week', { day: dayText(value, words) }) : dayText(value, words);
  }
  if (grouping.by === 'CUSTOM_FIELD' && grouping.type === 'CHECKBOX') return t(`analytics.dashboards.key.${value === 'true' ? 'yes' : 'no'}`);
  const closed = CLOSED_SETS[grouping.by];
  if (closed !== undefined) return t(`${closed}.${value}`);
  return name ?? t(OF_THE_PRODUCT.has(grouping.by) ? 'analytics.dashboards.key.notInProduct' : 'analytics.dashboards.key.gone');
}

export const groupingName = (grouping: ReportGroupingOfResult, { t }: ReportWords): string => {
  if (grouping.by === 'TIME') return t(`analytics.dashboards.step.${grouping.step}`);
  return (grouping.by === 'CUSTOM_FIELD' ? grouping.name : undefined) ?? t(`analytics.dashboards.dimension.${grouping.by}`);
};

/** The one figure a group is drawn by; `null` when nothing was measured, which is not a zero. */
export const valueOf = (kind: ReportMeasureKind, figures: ReportFigures): number | null =>
  kind === 'DURATION' ? (figures.medianSeconds ?? null) : kind === 'RATIO' ? (figures.percentage ?? null) : figures.count;

export function figureText(kind: ReportMeasureKind, value: number | null, words: ReportWords): string {
  if (value === null) return NO_DURATION;
  return kind === 'DURATION' ? formatDuration(value) : kind === 'RATIO' ? words.t('analytics.dashboards.percent', { value: numberText(value, words, 1) }) : numberText(value, words);
}

/** The times that are worth adding up: what the tickets spent in each status, or waiting for a request. The sum of how long each one took to be resolved says nothing. */
const ADDED_UP: ReadonlySet<ReportMeasure> = new Set(['TIME_IN_STATUS', 'REQUEST_WAITING_TIME']);

/** What goes with that figure: from how many it comes, and the average beside the median. Nothing for a count. */
export function detailText(measure: ReportMeasure, figures: ReportFigures, words: ReportWords): string {
  const kind = kindOf(measure);
  const count = numberText(figures.count, words);
  if (kind === 'RATIO') return words.t('analytics.dashboards.detail.ratio', { met: numberText(figures.met ?? 0, words), count });
  if (kind !== 'DURATION') return '';
  const average = formatDuration(figures.averageSeconds ?? null);
  if (!ADDED_UP.has(measure)) return words.t('analytics.dashboards.detail.duration', { average, count });
  return words.t('analytics.dashboards.detail.addedUp', { average, total: formatDuration(figures.totalSeconds ?? null), count });
}

/** A figure of the table: as it is read, and as a number for a file (`null`: nothing was measured). */
export interface ReportCell {
  readonly text: string;
  readonly number: number | null;
}
export interface ReportTableRow {
  readonly id: string;
  /** How many there are behind it: with none there is nothing to open. */
  readonly count: number;
  readonly keys: readonly ReportKey[];
  readonly names: readonly string[];
  readonly figures: readonly ReportCell[];
}
export interface ReportTableModel {
  /** One per grouping, and then one per figure. */
  readonly headers: readonly string[];
  readonly figureKeys: readonly FigureKey[];
  readonly rows: readonly ReportTableRow[];
  readonly total: readonly ReportCell[];
}

export type FigureKey = 'count' | 'medianSeconds' | 'averageSeconds' | 'totalSeconds' | 'met' | 'breached' | 'percentage';
const FIGURES: Readonly<Record<ReportMeasureKind, readonly FigureKey[]>> = {
  COUNT: ['count'],
  STOCK: ['count'],
  DURATION: ['medianSeconds', 'averageSeconds', 'count'],
  RATIO: ['met', 'breached', 'percentage'],
};
const figuresOf = (measure: ReportMeasure): readonly FigureKey[] => (ADDED_UP.has(measure) ? ['medianSeconds', 'averageSeconds', 'totalSeconds', 'count'] : FIGURES[kindOf(measure)]);
export const isSeconds = (key: FigureKey): boolean => key === 'medianSeconds' || key === 'averageSeconds' || key === 'totalSeconds';

const cellsOf = (keys: readonly FigureKey[], figures: ReportFigures, words: ReportWords): ReportCell[] =>
  keys.map((key) => {
    const number = figures[key] ?? null;
    const text = isSeconds(key) ? formatDuration(number) : key === 'percentage' ? figureText('RATIO', number, words) : numberText(number ?? 0, words);
    return { text, number };
  });

/** Every group of the result, which a chart may join, with every figure of its measure. */
export function tableModel({ measure, groupings, figures }: ReportCardResult, words: ReportWords): ReportTableModel {
  const figureKeys = figuresOf(measure);
  return {
    headers: [...groupings.map((grouping) => groupingName(grouping, words)), ...figureKeys.map((key) => words.t(`analytics.dashboards.figure.${key}`))],
    figureKeys,
    rows: (figures?.groups ?? []).map((group) => ({
      id: group.id,
      count: group.figures.count,
      keys: group.keys,
      names: group.keys.map((key, index) => keyName(key, groupings[index] as ReportGroupingOfResult, words)),
      figures: cellsOf(figureKeys, group.figures, words),
    })),
    total: figures === null ? [] : cellsOf(figureKeys, figures.total, words),
  };
}

/** What a card measures, in one line: «Tickets creados por semana y prioridad», with the hours of a time. Under a `title` that says the first part in the same words, only the rest. */
export function summaryText({ measure, hours, groupings }: Pick<ReportCardResult, 'measure' | 'hours'> & { readonly groupings: readonly ReportGroupingOfResult[] }, words: ReportWords, title?: string): string {
  const { t, locale } = words;
  // The name of a form field is somebody's own words: only ours go in lower case in the middle of a line.
  const names = groupings.map((grouping) => (grouping.by === 'CUSTOM_FIELD' && grouping.name !== undefined ? `«${grouping.name}»` : groupingName(grouping, words).toLocaleLowerCase(locale)));
  const name = t(`analytics.dashboards.measure.${measure}`);
  const measured = names.length === 0 ? name : t('analytics.dashboards.measuredBy', { measure: name, groupings: new Intl.ListFormat(locale, { type: 'conjunction' }).format(names) });
  return [...(measured === title ? [] : [measured]), ...(hours === null ? [] : [t(`analytics.dashboards.hours.${hours}`)])].join(' · ');
}
