import { describe, expect, it } from 'vitest';
import type { ReportChartModel } from '../report-chart';
import { columnsOf, labelledRows, linePath, linePoints, markAt, rowAt, stepMark } from '../report-plot';

const chart = (values: (number | null | undefined)[][], more: Partial<ReportChartModel> = {}): ReportChartModel => ({
  kind: 'COUNT', inTime: true, stacked: true, max: 10,
  series: (values[0] ?? []).map((_, index) => ({ key: String(index), name: String(index), color: 'x' })),
  rows: values.map((marks, row) => ({ key: String(row), name: String(row), label: String(row), marks: marks.map((value, index) => (value === undefined ? undefined : { id: `${row}-${index}`, count: value ?? 0, value, text: '', detail: '' })) })),
  ...more,
});
const size = { width: 400, height: 100, top: 10 };

describe('the columns of a chart over time', () => {
  it('stand on the baseline, centred in their slot and never wider than 24 px', () => {
    const [column] = columnsOf(chart([[5], [10]]), size);
    expect(column).toMatchObject({ row: 0, series: 0, width: 24, x: 88, y: 50, height: 50, rounded: true });
  });

  it('are stacked with 2 px of surface between two parts, and only the last one is rounded', () => {
    const parts = columnsOf(chart([[2, 0, 3]]), size);
    expect(parts.map(({ series, y, height, rounded }) => [series, y, height, rounded])).toEqual([[0, 80, 20, false], [2, 50, 28, true]]);
  });

  it('go side by side when they do not add up, 2 px apart', () => {
    const [a, b] = columnsOf(chart([[2, 4]], { stacked: false }), size);
    expect(b && a && b.x - (a.x + a.width)).toBe(2);
    expect(a?.rounded && b?.rounded).toBe(true);
  });

  it('stay visible and inside their slot with a year of days', () => {
    const year = columnsOf(chart(Array.from({ length: 366 }, () => [1])), size);
    for (const { width } of year) expect(width).toBeGreaterThan(0.5);
    for (const [index, { x, width }] of year.entries()) expect(x + width).toBeLessThanOrEqual(((index + 1) * 400) / 366 + 0.001);
  });
});

describe('the line of a chart', () => {
  it('goes through the middle of each slot and breaks where nothing was measured', () => {
    const points = linePoints(chart([[0], [10], [null], [5]], { kind: 'DURATION', stacked: false }), 0, size);
    expect(points).toEqual([{ row: 0, x: 50, y: 100 }, { row: 1, x: 150, y: 0 }, undefined, { row: 3, x: 350, y: 50 }]);
    expect(linePath(points)).toBe('M50,100L150,0M350,50');
  });
});

describe('what is pointed at', () => {
  it('is the slot under the pointer, also past its ends', () => {
    expect([rowAt(-5, 400, 4), rowAt(120, 400, 4), rowAt(999, 400, 4)]).toEqual([0, 1, 3]);
  });

  it('is the part of the column at that height, or the nearest one', () => {
    const model = chart([[2, 3]]);
    expect([markAt(model, 'BARS', 0, 90, size), markAt(model, 'BARS', 0, 60, size), markAt(model, 'BARS', 0, 0, size)]).toEqual([0, 1, 1]);
    expect(markAt(chart([[2, 9]], { stacked: false }), 'LINE', 0, 15, size)).toBe(1);
  });
});

describe('the marks with the keyboard', () => {
  const model = chart([[1, 2], [undefined, 0], [3, null], [4, 5]]);
  it('go to the next slice that has something, in the same series where it can', () => {
    expect(stepMark(model, { row: 0, series: 1 }, 'row', 1)).toEqual({ row: 2, series: 0 });
    expect(stepMark(model, { row: 2, series: 0 }, 'row', 1)).toEqual({ row: 3, series: 0 });
    expect(stepMark(model, { row: 3, series: 0 }, 'series', 1)).toEqual({ row: 3, series: 1 });
  });
  it('stay where they are at the ends', () => {
    expect(stepMark(model, { row: 0, series: 0 }, 'row', -1)).toEqual({ row: 0, series: 0 });
    expect(stepMark(model, { row: 2, series: 0 }, 'series', 1)).toEqual({ row: 2, series: 0 });
  });
});

describe('the names of the axis', () => {
  it('are thinned until they do not touch, from the first one', () => {
    const days = Array.from({ length: 30 }, (_, index) => `${String(index + 1)} dic`);
    const shown = labelledRows(days, 400);
    expect(shown[0]).toBe(0);
    expect(shown.length).toBeGreaterThan(3);
    expect(shown.length).toBeLessThan(10);
    expect(labelledRows(['a', 'b'], 400)).toEqual([0, 1]);
  });
});
