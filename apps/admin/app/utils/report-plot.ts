import type { ReportChartModel, ReportMark } from './report-chart';

/** ADR-0192: where the marks of a chart over time go, in pixels, and which one the pointer or the keyboard is on. The components only draw (DESIGN.md, «Charts»). */
export interface PlotSize {
  readonly width: number;
  readonly height: number;
  /** The value at the top of the axis. */
  readonly top: number;
}
export interface MarkPlace {
  readonly row: number;
  readonly series: number;
}
export interface PlacedColumn extends MarkPlace {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Its end is the end of the column: the only one with round corners. */
  readonly rounded: boolean;
}
export interface PlacedPoint {
  readonly row: number;
  readonly x: number;
  readonly y: number;
}

const WIDEST = 24;
const GAP = 2;
/** The part of its slot a column takes, so that two slices never touch. */
const FILL = 0.72;

const slotOf = (width: number, count: number): number => width / Math.max(count, 1);

function stackedColumns(marks: readonly (ReportMark | undefined)[], row: number, centre: number, slot: number, { height, top }: PlotSize): PlacedColumn[] {
  const width = Math.min(WIDEST, slot * FILL);
  const drawn = marks.flatMap((mark, series) => (mark?.value ? [{ series, tall: (mark.value / top) * height }] : []));
  let floor = height;
  return drawn.map(({ series, tall }, index) => {
    // The surface shows between two parts; one that is thinner than the gap keeps what it has.
    const gap = index === 0 || tall <= GAP * 2 ? 0 : GAP;
    const placed = { row, series, x: centre - width / 2, y: floor - tall, width, height: tall - gap, rounded: index === drawn.length - 1 };
    floor -= tall;
    return placed;
  });
}

function groupedColumns(marks: readonly (ReportMark | undefined)[], row: number, centre: number, slot: number, { height, top }: PlotSize): PlacedColumn[] {
  const count = marks.length;
  const room = Math.min(slot * FILL, count * WIDEST + (count - 1) * GAP);
  const gap = room / count > GAP * 2 ? GAP : 0;
  const width = (room - gap * (count - 1)) / count;
  return marks.flatMap((mark, series) => {
    if (!mark?.value) return [];
    const tall = (mark.value / top) * height;
    return [{ row, series, x: centre - room / 2 + series * (width + gap), y: height - tall, width, height: tall, rounded: true }];
  });
}

/** The columns of every slice, from one baseline: on top of each other when they are parts of it, side by side when they do not add up. */
export function columnsOf(model: ReportChartModel, size: PlotSize): PlacedColumn[] {
  const slot = slotOf(size.width, model.rows.length);
  const place = model.stacked ? stackedColumns : groupedColumns;
  return model.rows.flatMap(({ marks }, row) => place(marks, row, (row + 0.5) * slot, slot, size));
}

/** A column whose end, and only its end, has round corners. */
export function columnPath({ x, y, width, height, rounded }: PlacedColumn): string {
  const r = rounded ? Math.min(4, width / 2, height) : 0;
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

/** One point per slice, in the middle of its slot; undefined where nothing was measured. */
export function linePoints(model: ReportChartModel, series: number, { width, height, top }: PlotSize): (PlacedPoint | undefined)[] {
  const slot = slotOf(width, model.rows.length);
  return model.rows.map(({ marks }, row) => {
    const value = marks[series]?.value ?? null;
    return value === null ? undefined : { row, x: (row + 0.5) * slot, y: height - (value / top) * height };
  });
}

/** It breaks where there is no point, and never joins across it. */
export const linePath = (points: readonly (PlacedPoint | undefined)[]): string =>
  points.map((point, index) => (point === undefined ? '' : `${points[index - 1] === undefined ? 'M' : 'L'}${point.x},${point.y}`)).join('');

export const rowAt = (x: number, width: number, count: number): number => Math.max(0, Math.min(count - 1, Math.floor(x / slotOf(width, count))));

/** The series of a slice that is nearest to a height: in a column, the part that is there. */
export function markAt(model: ReportChartModel, shape: 'BARS' | 'LINE', row: number, y: number, size: PlotSize, x?: number): number | undefined {
  const spans =
    shape === 'LINE'
      ? model.series.flatMap((_, series) => {
          const point = linePoints(model, series, size)[row];
          return point === undefined ? [] : [{ series, away: Math.abs(point.y - y) }];
        })
      : columnsOf(model, size)
          .filter((column) => column.row === row)
          .map((column) => ({
            series: column.series,
            // Side by side, it is the one under the pointer; stacked, the part at that height.
            away: model.stacked || x === undefined ? Math.max(column.y - y, y - (column.y + column.height), 0) : Math.max(column.x - x, x - (column.x + column.width), 0),
          }));
  return spans.sort((a, b) => a.away - b.away)[0]?.series;
}

/** Something was counted, so its tickets can be opened. */
export const opens = (mark: ReportMark | undefined): mark is ReportMark => mark !== undefined && mark.count > 0;

export const firstMark = (model: ReportChartModel): MarkPlace | undefined => {
  const row = model.rows.findIndex(({ marks }) => marks.some(opens));
  return row === -1 ? undefined : { row, series: model.rows[row]?.marks.findIndex(opens) ?? 0 };
};
export const lastMark = (model: ReportChartModel): MarkPlace | undefined => {
  const row = model.rows.findLastIndex(({ marks }) => marks.some(opens));
  return row === -1 ? undefined : { row, series: model.rows[row]?.marks.findIndex(opens) ?? 0 };
};

/** The next mark that opens something, one slice or one series away; the same place when there is none that way. */
export function stepMark(model: ReportChartModel, at: MarkPlace, along: 'row' | 'series', by: 1 | -1): MarkPlace {
  if (along === 'series') {
    const marks = model.rows[at.row]?.marks ?? [];
    for (let series = at.series + by; series >= 0 && series < marks.length; series += by) if (opens(marks[series])) return { row: at.row, series };
    return at;
  }
  for (let row = at.row + by; row >= 0 && row < model.rows.length; row += by) {
    const marks = model.rows[row]?.marks ?? [];
    if (opens(marks[at.series])) return { row, series: at.series };
    const series = marks.findIndex(opens);
    if (series !== -1) return { row, series };
  }
  return at;
}

/** Which slices are named under the axis: one of every so many, from the first, until no name touches the next. The names are about 7 px a letter at 13 px. */
export function labelledRows(labels: readonly string[], width: number): number[] {
  const widest = Math.max(0, ...labels.map((label) => label.length)) * 7 + 16;
  const slot = slotOf(width, labels.length);
  const every = Math.max(1, Math.ceil(widest / slot));
  // The last ones keep their name only while it fits before the edge.
  return labels.flatMap((_, index) => (index % every === 0 && (index === 0 || (index + 0.5) * slot + widest / 2 <= width + 16) ? [index] : []));
}
