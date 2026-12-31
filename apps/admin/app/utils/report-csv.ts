import type { ReportCardResult } from '@tasuke/sdk';
import { tableModel } from './report-results';
import type { FigureKey, ReportWords } from './report-results';

/** A name that a spreadsheet would run as a formula is told to be text (OWASP, CSV injection): a company or a tag may be called `=HYPERLINK(...)`. */
const asText = (value: string): string => (/^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value);
const isSeconds = (key: FigureKey): boolean => key === 'medianSeconds' || key === 'averageSeconds';

/**
 * ADR-0192 §6: the table of a card as a file, with the names and the numbers as the spreadsheet of the reader's language takes them (in Spanish, `;` between the columns and a
 * decimal comma). A time is in hours, so that it can be added up, and a slice of time is its first day. No total is a sum: it is the one of the result.
 */
export function reportCsv(result: ReportCardResult, words: ReportWords): string {
  const { headers, figureKeys, rows, total } = tableModel(result, words);
  const spanish = words.locale.startsWith('es');
  const separator = spanish ? ';' : ',';
  const quoted = (text: string): string => (/["\r\n]/.test(text) || text.includes(separator) ? `"${text.replaceAll('"', '""')}"` : text);
  const numberOf = (value: number | null, key: FigureKey | undefined): string => {
    if (value === null) return '';
    const written = String(key !== undefined && isSeconds(key) ? Math.round((value / 3600) * 100) / 100 : value);
    return spanish ? written.replace('.', ',') : written;
  };
  const names = result.groupings.length;
  const heads = headers.map((header, index) => {
    const key = figureKeys[index - names];
    return key !== undefined && isSeconds(key) ? words.t('analytics.dashboards.csv.hours', { figure: header }) : header;
  });
  const nameOf = (row: (typeof rows)[number], index: number): string => {
    const grouping = result.groupings[index];
    const day = row.keys[index]?.value;
    if (grouping?.by === 'TIME' && typeof day === 'string') return grouping.step === 'MONTH' ? day.slice(0, 7) : day;
    return row.names[index] ?? '';
  };
  const lines = [
    heads,
    ...rows.map((row) => [...row.names.map((_, index) => nameOf(row, index)), ...row.figures.map(({ number }, index) => numberOf(number, figureKeys[index]))]),
    [words.t('analytics.dashboards.table.total'), ...Array.from({ length: Math.max(names - 1, 0) }, () => ''), ...total.map(({ number }, index) => numberOf(number, figureKeys[index]))],
  ];
  // Without a grouping the only line is the total, under a first column with nothing to say.
  if (names === 0) lines[0] = ['', ...heads];
  // The mark says the file is UTF-8: without it, the accents of a name break in Excel.
  return `\uFEFF${lines.map((cells) => cells.map((cell) => quoted(asText(cell))).join(separator)).join('\r\n')}`;
}

/** The name of the file: the card and its days, without what a file system refuses. */
export const reportFileName = (title: string, { from, to }: Pick<ReportCardResult, 'from' | 'to'>): string =>
  // eslint-disable-next-line no-control-regex -- a control character is one of the things a file name cannot have
  `${title.replaceAll(/[\\/:*?"<>|\u0000-\u001F]/g, ' ').replaceAll(/\s+/g, ' ').trim()} ${from} ${to}.csv`;
