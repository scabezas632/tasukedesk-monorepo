import type { ReportCardResult } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { group, NONE, OTHERS, reportResult as result, value } from '../../test-support/reports';
import { i18n } from '../../test-support/setup';
import { chartModel, ticksOf } from '../report-chart';
import { reportCsv, reportFileName } from '../report-csv';
import { detailText, keyName, summaryText, tableModel, figureText } from '../report-results';
import type { ReportWords } from '../report-results';

const words: ReportWords = { t: (key, params) => i18n.global.t(key, params ?? {}), locale: 'es' };

describe('the words of a figure', () => {
  it('names a group by what it is, and says without what a ticket is', () => {
    expect(keyName(value('t1', 'Facturación'), { by: 'TOPIC' }, words)).toBe('Facturación');
    expect(keyName(NONE, { by: 'TOPIC' }, words)).toBe('Sin tema');
    expect(keyName(OTHERS, { by: 'TOPIC' }, words)).toBe('Otros');
    expect(keyName(value('URGENT'), { by: 'PRIORITY' }, words)).toBe('Urgente');
    expect(keyName(value('WAITING_CUSTOMER'), { by: 'STATUS_CATEGORY' }, words)).toBe('Esperando al cliente');
    expect(keyName(value('WEB'), { by: 'SOURCE' }, words)).toBe('Widget');
    expect(keyName(value('true', 'true'), { by: 'CUSTOM_FIELD', fieldId: 'f', name: 'Facturable', type: 'CHECKBOX' }, words)).toBe('Sí');
  });

  it('never shows an id for what it cannot name', () => {
    expect(keyName(value('t9'), { by: 'TOPIC' }, words)).toBe('No está en este producto');
    expect(keyName(value('a9'), { by: 'ASSIGNEE' }, words)).toBe('Ya no existe');
  });

  it('names a slice of time by its first day, whatever the zone of the browser', () => {
    expect(keyName(value('2026-12-07'), { by: 'TIME', step: 'DAY' }, words)).toBe('7 dic');
    expect(keyName(value('2026-12-07'), { by: 'TIME', step: 'WEEK' }, words)).toBe('Semana del 7 dic');
    expect(keyName(value('2026-12-01'), { by: 'TIME', step: 'MONTH' }, words)).toBe('dic 2026');
  });

  it('says what a card measures in one line', () => {
    expect(summaryText({ measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }] }, words)).toBe('Tickets creados por semana y prioridad');
    expect(summaryText({ measure: 'RESOLUTION_TIME', hours: 'BUSINESS', groupings: [{ by: 'CUSTOM_FIELD', fieldId: 'f', name: 'Módulo', type: 'SELECT' }] }, words)).toBe('Tiempo de resolución por «Módulo» · Horas hábiles');
    expect(summaryText({ measure: 'TICKETS_OPEN', hours: null, groupings: [] }, words)).toBe('Tickets abiertos');
    expect(summaryText({ measure: 'RESOLUTION_TIME', hours: 'ELAPSED', groupings: [] }, words, 'Tiempo de resolución')).toBe('Tiempo real');
    expect(summaryText({ measure: 'TICKETS_OPEN', hours: null, groupings: [] }, words, 'Tickets abiertos')).toBe('');
  });

  it('tells what was not measured from a zero', () => {
    expect(figureText('DURATION', null, words)).toBe('—');
    expect(figureText('DURATION', 5400, words)).toBe('1h 30m');
    expect(figureText('RATIO', 87.5, words)).toBe('87,5 %');
    expect(figureText('COUNT', 12345, words)).toBe('12.345');
    expect(detailText('FIRST_RESPONSE_SLA', { count: 12, met: 9, breached: 3, percentage: 75 }, words)).toBe('9 de 12 en plazo');
    const time = { count: 12, medianSeconds: 60, averageSeconds: 7200, totalSeconds: 86_400 };
    expect(detailText('RESOLUTION_TIME', time, words)).toBe('Promedio 2h · 12 medidos');
    for (const spent of ['TIME_IN_STATUS', 'REQUEST_WAITING_TIME'] as const) expect(detailText(spent, time, words)).toBe('Promedio 2h · Acumulado 1d · 12 medidos');
    expect(detailText('TICKETS_CREATED', { count: 3 }, words)).toBe('');
  });
});

describe('the chart of a result', () => {
  it('has one row per group and one series without a second grouping', () => {
    const model = chartModel(result({ groupings: [{ by: 'TOPIC' }], groups: [group([value('t1', 'Facturación')], 5), group([NONE], 2)] }), words);
    expect(model?.rows.map(({ name, marks }) => [name, marks[0]?.value])).toEqual([['Facturación', 5], ['Sin tema', 2]]);
    expect(model?.series).toHaveLength(1);
    expect(model).toMatchObject({ kind: 'COUNT', max: 5, stacked: true });
  });

  it('gives a member of a closed set the same colour whichever others are there', () => {
    const colours = (priorities: string[]) => {
      const model = chartModel(result({ groupings: [{ by: 'TOPIC' }, { by: 'PRIORITY' }], groups: priorities.map((priority) => group([value('t1', 'A'), value(priority)], 1)) }), words);
      return Object.fromEntries((model?.series ?? []).map(({ name, color }) => [name, color]));
    };
    const all = colours(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
    expect(colours(['LOW', 'URGENT'])).toEqual({ Urgente: all.Urgente, Baja: all.Baja });
    expect(new Set(Object.values(all)).size).toBe(4);
  });

  it('draws the rest in the neutral colour, last, whatever its size', () => {
    const model = chartModel(result({ groupings: [{ by: 'TOPIC' }, { by: 'COMPANY' }], groups: [group([value('t1', 'A'), OTHERS], 9), group([value('t1', 'A'), value('c2', 'Zeta')], 3), group([value('t1', 'A'), value('c1', 'Alfa')], 1)] }), words);
    expect(model?.series.map(({ name }) => name)).toEqual(['Alfa', 'Zeta', 'Otros']);
    expect(model?.series.at(-1)?.color).toBe('var(--color-data-rest)');
    expect(model?.rows[0]?.marks.map((mark) => mark?.value)).toEqual([1, 3, 9]);
    expect(model?.max).toBe(13);
    expect(model?.rows[0]?.total).toBe('13');
  });

  it('only stacks what adds up: never a median, a percentage or something in two series', () => {
    const groups = [group([value('t1', 'A'), value('HIGH')], 2, { medianSeconds: 60, averageSeconds: 60 }), group([value('t1', 'A'), value('LOW')], 1, { medianSeconds: 90, averageSeconds: 90 })];
    const groupings: ReportCardResult['groupings'] = [{ by: 'TOPIC' }, { by: 'PRIORITY' }];
    expect(chartModel(result({ measure: 'RESOLUTION_TIME', hours: 'ELAPSED', groupings, groups }), words)).toMatchObject({ stacked: false, max: 90 });
    expect(chartModel(result({ groupings, groups, overlaps: true }), words)).toMatchObject({ stacked: false, max: 2, rows: [expect.not.objectContaining({ total: expect.anything() as string })] });
  });

  it('has nothing to draw without groups or without anything counted', () => {
    expect(chartModel(result({}), words)).toBeUndefined();
    expect(chartModel(result({ groupings: [{ by: 'TIME', step: 'DAY' }], groups: [group([value('2026-12-01')], 0)] }), words)).toBeUndefined();
    expect(chartModel(result({ figures: null }), words)).toBeUndefined();
  });

  it('puts whole, round numbers on the axis', () => {
    const labels = (kind: Parameters<typeof ticksOf>[0], max: number) => ticksOf(kind, max, words).map(({ label }) => label);
    expect(labels('COUNT', 3)).toEqual(['0', '1', '2', '3']);
    expect(labels('COUNT', 170)).toEqual(['0', '50', '100', '150', '200']);
    expect(labels('DURATION', 9000)).toEqual(['0', '1h', '2h', '3h']);
    expect(labels('DURATION', 400_000)).toEqual(['0', '2d', '4d', '6d']);
    expect(labels('RATIO', 40)).toEqual(['0 %', '25 %', '50 %', '75 %', '100 %']);
  });
});

describe('the table and the file of a result', () => {
  const byTopic = result({ groupings: [{ by: 'TOPIC' }], groups: [group([value('t1', '=HYPERLINK("x")')], 5), group([value('t2', 'Pagos; "ya"')], 2)] });

  it('has the groups, every figure of the measure and the total', () => {
    const table = tableModel(result({ measure: 'FIRST_RESPONSE_SLA', groupings: [{ by: 'PRIORITY' }], groups: [group([value('HIGH')], 4, { met: 3, breached: 1, percentage: 75 })], total: { count: 4, met: 3, breached: 1, percentage: 75 } }), words);
    expect(table.headers).toEqual(['Prioridad', 'En plazo', 'Vencidos', 'Porcentaje']);
    expect(table.rows.map(({ names, figures }) => [...names, ...figures.map(({ text }) => text)])).toEqual([['Alta', '3', '1', '75 %']]);
    expect(table.total.map(({ text }) => text)).toEqual(['3', '1', '75 %']);
  });

  it('never lets a name be read as a formula, and quotes what the format needs', () => {
    const lines = reportCsv(byTopic, words).split('\r\n');
    expect(lines[0]).toBe('\uFEFFTema;Cantidad');
    expect(lines[1]).toBe(`"'=HYPERLINK(""x"")";5`);
    expect(lines[2]).toBe('"Pagos; ""ya""";2');
    expect(lines[3]).toBe('Total;7');
    for (const start of ['=', '+', '-', '@', '\t', '\r', '\n']) {
      const [, line = ''] = reportCsv(result({ groupings: [{ by: 'TOPIC' }], groups: [group([value('t', `${start}1`)], 1)] }), words).split('\r\n');
      expect(line.replace(/^"/, '').startsWith("'"), JSON.stringify(start)).toBe(true);
    }
  });

  it('writes the numbers as the spreadsheet of that language reads them: hours for a time, the first day of a slice', () => {
    const times = result({ measure: 'RESOLUTION_TIME', hours: 'ELAPSED', groupings: [{ by: 'TIME', step: 'MONTH' }], groups: [group([value('2026-12-01')], 2, { medianSeconds: 5400, averageSeconds: null })], total: { count: 2, medianSeconds: 5400, averageSeconds: 5400 } });
    expect(reportCsv(times, words).split('\r\n').slice(0, 2)).toEqual(['\uFEFFMes;Mediana (horas);Promedio (horas);Cantidad', '2026-12;1,5;;2']);
    expect(reportCsv(times, { ...words, locale: 'en' }).split('\r\n')[1]).toBe('2026-12,1.5,,2');
  });

  it('adds up the time spent in each status: in the table and in the file', () => {
    const spent = { medianSeconds: 3600, averageSeconds: 5400, totalSeconds: 10_800 };
    const inStatus = result({ measure: 'TIME_IN_STATUS', hours: 'BUSINESS', groupings: [{ by: 'STATUS_CATEGORY' }], groups: [group([value('OPEN')], 2, spent)], total: { count: 2, ...spent } });
    expect(tableModel(inStatus, words).headers.slice(1)).toEqual(['Mediana', 'Promedio', 'Acumulado', 'Cantidad']);
    expect(tableModel(inStatus, words).total.map(({ text }) => text)).toEqual(['1h', '1h 30m', '3h', '2']);
    expect(reportCsv(inStatus, words).split('\r\n')[2]).toBe('Total;1;1,5;3;2');
  });

  it('names the file after the card and its days, with nothing a system refuses', () => {
    expect(reportFileName('Creados / por: tema', byTopic)).toBe('Creados por tema 2026-12-01 2026-12-31.csv');
  });
});
