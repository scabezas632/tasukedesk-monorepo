import type { ReportCardResult, ReportFigures, ReportKey } from '@tasuke/sdk';
import { formatDuration } from './durations';
import { dayText, detailText, keyName, kindOf, numberText, valueOf, figureText } from './report-results';
import type { ReportGroupingOfResult, ReportMeasureKind, ReportWords } from './report-results';

/** ADR-0192 §1: what a chart draws, before any size on screen. The API already joined the groups a chart does not draw («Otros»). */
export interface ReportSeries {
  readonly key: string;
  readonly name: string;
  /** A `--color-data-*` token (DESIGN.md, «Data colours»). */
  readonly color: string;
}
export interface ReportMark {
  /** The group the API gives the tickets of. */
  readonly id: string;
  /** How many tickets, escalations or requests it is of. With none there is nothing to open, though a percentage of 0 may have some. */
  readonly count: number;
  readonly value: number | null;
  readonly text: string;
  readonly detail: string;
}
export interface ReportRow {
  readonly key: string;
  readonly name: string;
  /** Shorter, for an axis. */
  readonly label: string;
  /** One per series, in its order; undefined where there is nothing. */
  readonly marks: readonly (ReportMark | undefined)[];
  /** All its series together, in words, when they are parts of it. */
  readonly total?: string;
}
export interface ReportChartModel {
  readonly kind: ReportMeasureKind;
  readonly inTime: boolean;
  readonly series: readonly ReportSeries[];
  readonly rows: readonly ReportRow[];
  /** The series of a row are parts of it. Never of a median or a percentage, nor when something is in two of them. */
  readonly stacked: boolean;
  /** The largest value of the chart, of a whole row when it is stacked. */
  readonly max: number;
}

export const DATA_COLORS: readonly string[] = [1, 2, 3, 4, 5, 6].map((slot) => `var(--color-data-${String(slot)})`);
export const REST_COLOR = 'var(--color-data-rest)';

/** The members of a closed set in the order they are read: each one keeps its place, and so its colour, whichever of the others are there. */
const ORDERS: Partial<Record<ReportGroupingOfResult['by'], readonly string[]>> = {
  PRIORITY: ['URGENT', 'HIGH', 'NORMAL', 'LOW'],
  STATUS_CATEGORY: ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'],
  SOURCE: ['EMAIL', 'WEB', 'API', 'INTERNAL'],
};

const keyText = ({ kind, value }: ReportKey): string => `${kind}:${value ?? ''}`;

function seriesOf(keys: readonly ReportKey[], grouping: ReportGroupingOfResult, words: ReportWords): ReportSeries[] {
  const order = ORDERS[grouping.by];
  const named = keys.map((key) => ({ kind: key.kind, value: key.value ?? '', key: keyText(key), name: keyName(key, grouping, words) }));
  if (order !== undefined) return named.sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value)).map(({ key, name, value }) => ({ key, name, color: DATA_COLORS[order.indexOf(value)] ?? REST_COLOR }));
  // By name, never by size: a period in which another one is the largest does not swap their colours.
  const rank = { VALUE: 0, NONE: 1, OTHERS: 2 } as const;
  return named
    .sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name, words.locale) || a.key.localeCompare(b.key))
    .map(({ key, name, kind }, index) => ({ key, name, color: kind === 'OTHERS' ? REST_COLOR : (DATA_COLORS[index] ?? REST_COLOR) }));
}

const distinct = (keys: readonly ReportKey[]): ReportKey[] => [...new Map(keys.map((key) => [keyText(key), key])).values()];

/** Undefined when there is nothing to draw: a card without groups, without figures or with nothing counted in any of them. */
export function chartModel({ measure, groupings, figures }: ReportCardResult, words: ReportWords): ReportChartModel | undefined {
  const [first, second] = groupings;
  if (figures === null || first === undefined || figures.chart.every((group) => group.figures.count === 0)) return undefined;
  const kind = kindOf(measure);
  const markOf = (id: string, own: ReportFigures): ReportMark => {
    const value = valueOf(kind, own);
    return { id, count: own.count, value, text: figureText(kind, value, words), detail: detailText(measure, own, words) };
  };

  const series = second === undefined ? [{ key: '', name: '', color: DATA_COLORS[0] as string }] : seriesOf(distinct(figures.chart.flatMap(({ keys }) => keys[1] ?? [])), second, words);
  const marks = new Map(figures.chart.map(({ id, keys, figures: own }) => [`${keyText(keys[0] as ReportKey)}|${keys[1] === undefined ? '' : keyText(keys[1])}`, markOf(id, own)]));
  const stacked = (kind === 'COUNT' || kind === 'STOCK') && (second === undefined || !figures.overlaps);
  const sum = (row: Pick<ReportRow, 'marks'>): number => row.marks.reduce((total, mark) => total + (mark?.value ?? 0), 0);
  const largest = (row: ReportRow): number => (stacked ? sum(row) : Math.max(...row.marks.map((mark) => mark?.value ?? 0)));
  const rows = distinct(figures.chart.map(({ keys }) => keys[0] as ReportKey)).map((key): ReportRow => {
    const name = keyName(key, first, words);
    const label = first.by === 'TIME' && first.step === 'WEEK' && key.value !== null ? dayText(key.value, words) : name;
    const row = { key: keyText(key), name, label, marks: series.map((one) => marks.get(`${keyText(key)}|${one.key}`)) };
    return stacked && series.length > 1 ? { ...row, total: numberText(sum(row), words) } : row;
  });
  return { kind, inTime: first.by === 'TIME', series, rows, stacked, max: Math.max(...rows.map(largest)) };
}

export interface ReportTick {
  readonly value: number;
  readonly label: string;
}
const [MINUTE, HOUR, DAY] = [60, 3600, 86_400];
const TIME_STEPS: readonly number[] = [1, 2, 5, 10, 15, 30].map((n) => n * MINUTE).concat([1, 2, 4, 6, 12].map((n) => n * HOUR), [1, 2, 5, 10, 20, 50, 100, 200, 500].map((n) => n * DAY));
const MOST_STEPS = 4;

function stepOf(kind: ReportMeasureKind, max: number): number {
  if (kind === 'DURATION') return TIME_STEPS.find((step) => max <= step * MOST_STEPS) ?? 1000 * DAY;
  for (let size = 1; ; size *= 10) for (const step of [size, 2 * size, 5 * size]) if (max <= step * MOST_STEPS) return step;
}

/** The values of the axis, from zero to the first one no figure goes over: the bars start at zero, so their length is the figure. */
export function ticksOf(kind: ReportMeasureKind, max: number, words: ReportWords): ReportTick[] {
  if (kind === 'RATIO') return [0, 25, 50, 75, 100].map((value) => ({ value, label: figureText(kind, value, words) }));
  const step = stepOf(kind, max);
  const steps = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: steps + 1 }, (_, index) => {
    const value = index * step;
    return { value, label: value === 0 ? '0' : kind === 'DURATION' ? formatDuration(value) : numberText(value, words) };
  });
}
