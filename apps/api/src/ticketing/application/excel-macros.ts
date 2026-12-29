import type { CompoundEntry, CompoundFile, CompoundStream } from './compound-file.js';

/** The records of the workbook stream of an .xls that say what it carries ([MS-XLS] 2.3.2; the same in Excel 5.0/95). */
const RECORD = { BOF: 0x0809, EOF: 0x000a, FILE_PASS: 0x002f, BOUND_SHEET: 0x0085 } as const;
/** The stream of the workbook: Excel 97-2003 writes the first, Excel 5.0/95 the second, and a file for both has the two. */
const WORKBOOK_STREAMS: readonly string[] = ['WORKBOOK', 'BOOK'];
/** The versions a `BOF` may say, of Excel 5.0/95 and of 97-2003. Either is found in either stream; the records read here are the same in both. */
const VERSIONS: readonly number[] = [0x0500, 0x0600];
/** What a `BOF` starts. */
const STARTS = { WORKBOOK: 0x0005, VBA_MODULE: 0x0006, WORKSHEET: 0x0010, CHART: 0x0020, MACRO_SHEET: 0x0040 } as const;
/** What the list of sheets says each one is; a module is one only in Excel 5.0. */
const LISTED = { WORKSHEET: 0, MACRO_SHEET: 1, CHART: 2, VBA_MODULE: 6 } as const;
/** The storages of a VBA project: of Excel 97-2003, of Excel 95, and the one inside the first, which an embedded Word document has too. */
const VBA_STORAGES: ReadonlySet<string> = new Set(['_VBA_PROJECT_CUR', '_VBA_PROJECT', 'VBA']);
/** The stream of an embedded Office file of today, and of a PowerPoint of before 2007, which keeps its macros inside it, compressed: it is not looked into. */
const OFFICE_FILE = 'PACKAGE';
const POWERPOINT = 'POWERPOINT DOCUMENT';
/** The most Office files of today a workbook may embed: each one is inflated to look at it, so their number is what bounds the cost. */
const MAX_OFFICE_FILES = 50;

/**
 * What an Excel workbook of before 2007 says of its macros (ADR-0180 §2): `NONE`, checked; `NOT_RULED_OUT`, it has them, or a password hides whether it does;
 * `UNREADABLE`, it is not a workbook this can check.
 */
export type ExcelMacros = 'NONE' | 'NOT_RULED_OUT' | 'UNREADABLE';

/** The names of a compound file are the same whatever their case. */
const isNamed = (entry: CompoundEntry, name: string): boolean => entry.name.toUpperCase() === name;

/** Whether these are the entries of an Excel workbook of before 2007: a workbook stream at the root, and never two of the same name. */
export const isExcelWorkbook = (entries: readonly CompoundEntry[]): boolean => {
  const counts = WORKBOOK_STREAMS.map((name) => entries.filter((entry) => entry.atRoot && entry.isStream && isNamed(entry, name)).length);
  return counts.some((count) => count === 1) && counts.every((count) => count <= 1);
};

/**
 * Whether a workbook has macros, of both kinds Excel runs: a VBA project, which is a storage of the file, and the macro sheets of Excel 4.0, which are sheets of
 * the workbook and leave no project. What is embedded in it counts too, since it opens from it: other workbooks, and the Office files of today, which are a zip in
 * a stream named `Package` (`macrosOfOfficeFile` says it of one). What cannot be read is never taken for clean.
 */
export function excelMacrosOf({ entries, complete }: CompoundFile, macrosOfOfficeFile: (bytes: Uint8Array) => ExcelMacros): ExcelMacros {
  if (entries.some((entry) => VBA_STORAGES.has(entry.name.toUpperCase()))) return 'NOT_RULED_OUT';
  const streams = entries.filter((entry) => entry.isStream);
  if (!complete || streams.some((entry) => isNamed(entry, POWERPOINT)) || streams.filter((entry) => isNamed(entry, OFFICE_FILE)).length > MAX_OFFICE_FILES) return 'UNREADABLE';
  const found = streams.flatMap((entry): ExcelMacros[] => {
    if (WORKBOOK_STREAMS.includes(entry.name.toUpperCase())) return [macroSheetsOf(entry.open())];
    if (!isNamed(entry, OFFICE_FILE)) return [];
    const officeFile = entry.open()?.copy();
    return [officeFile === undefined ? 'UNREADABLE' : macrosOfOfficeFile(officeFile)];
  });
  if (found.includes('NOT_RULED_OUT')) return 'NOT_RULED_OUT';
  return found.includes('UNREADABLE') ? 'UNREADABLE' : 'NONE';
}

const u16 = (stream: CompoundStream, at: number): number => stream.byteAt(at) + stream.byteAt(at + 1) * 0x100;
const u32 = (stream: CompoundStream, at: number): number => u16(stream, at) + u16(stream, at + 2) * 0x10000;
/** What the `BOF` record at a position starts, or `undefined` when there is none there. */
const startAt = (stream: CompoundStream, at: number): number | undefined =>
  at + 8 <= stream.size && u16(stream, at) === RECORD.BOF && VERSIONS.includes(u16(stream, at + 4)) ? u16(stream, at + 6) : undefined;

/** The macro sheets of a workbook stream, from its globals: the records up to the first `EOF`, with one per sheet. */
function macroSheetsOf(stream: CompoundStream | undefined): ExcelMacros {
  if (stream === undefined || startAt(stream, 0) !== STARTS.WORKBOOK) return 'UNREADABLE';
  let sheets = 0;
  let unknown = 0;
  for (let at = 4 + u16(stream, 2); at + 4 <= stream.size; at += 4 + u16(stream, at + 2)) {
    const record = u16(stream, at);
    if (record === RECORD.EOF) return sheets > 0 && unknown === 0 ? 'NONE' : 'UNREADABLE'; // a workbook has one sheet at least
    if (record === RECORD.BOF) return 'UNREADABLE'; // its end would be taken for the one of the globals
    if (record === RECORD.FILE_PASS) return 'NOT_RULED_OUT'; // the records after it are encrypted
    if (record !== RECORD.BOUND_SHEET) continue;
    // The list and the sheet itself both say what it is: a file made to deceive could say one thing in each.
    const listed = stream.byteAt(at + 9);
    const starts = startAt(stream, u32(stream, at + 4));
    if (listed === LISTED.MACRO_SHEET || listed === LISTED.VBA_MODULE || starts === STARTS.MACRO_SHEET || starts === STARTS.VBA_MODULE) return 'NOT_RULED_OUT';
    const isSheet = (listed === LISTED.WORKSHEET || listed === LISTED.CHART) && (starts === STARTS.WORKSHEET || starts === STARTS.CHART);
    sheets += 1;
    if (!isSheet) unknown += 1;
  }
  return 'UNREADABLE'; // no `EOF`: the list of sheets may be cut short
}
