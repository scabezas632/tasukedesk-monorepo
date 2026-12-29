import { inflateRawSync } from 'node:zlib';
import { AttachmentType } from '../domain/attachment-type.js';
import type { SniffedContent } from '../domain/attachment-type.js';
import { isCompoundFile, readCompoundFile } from './compound-file.js';
import { excelMacrosOf, isExcelWorkbook } from './excel-macros.js';
import type { ExcelMacros } from './excel-macros.js';

const TYPE = (type: AttachmentType): SniffedContent => ({ kind: 'TYPE', type });
const DENIED: SniffedContent = { kind: 'DENIED' };
const UNKNOWN: SniffedContent = { kind: 'UNKNOWN' };

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean => bytes.length >= at + signature.length && signature.every((byte, i) => bytes[at + i] === byte);
const ascii = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, Math.min(to, bytes.length)));

/** The brands of an ISO-BMFF `ftyp` box that are HEIF/HEIC images. */
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
/** The brands of an `ftyp` box that are AVIF images (ADR-0166 §2): the same container as HEIF, with other compression. */
const AVIF_BRANDS = new Set(['avif', 'avis']);
/** The HEIF brands that name no compression: the compatible brands say whether the image is a HEIC or an AVIF. */
const GENERIC_HEIF_BRANDS = new Set(['mif1', 'msf1']);
/** The sizes of the header a bitmap has after its 14-byte file header, one per version of the format: `BM` alone is also how a text may start. */
const BMP_HEADER_SIZES = new Set([12, 40, 52, 56, 64, 108, 124]);
/** The ISO video brands of an `ftyp` box that make an mp4 (ADR-0123 §4); QuickTime (`qt  `) is not one. */
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash']);
/** How far the header of a Matroska family file is read for its `DocType`: a recorder writes it in the first few dozen bytes. */
const EBML_HEADER_LIMIT = 64;

/**
 * What a file is, by its bytes only (ADR-0049 §3): the signature of an image, a video (ADR-0123 §4) or a PDF, the parts of an Office or OpenDocument file, or UTF-8 text. Anything
 * that runs is `DENIED` (executables of Windows, Linux and macOS, installers, Java and Android archives, Office documents with macros, scripts with a `#!`,
 * HTML and SVG); an Excel workbook of before 2007 with macros is `MACROS` (ADR-0180); anything else not recognized is `UNKNOWN`. Never the name and never the type the browser declared: `classifyAttachment` checks the name
 * against this. The types of the installation only save work: the macros of a type it does not take are not looked for.
 */
export function sniffAttachment(bytes: Uint8Array, allowedTypes: readonly AttachmentType[]): SniffedContent {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return TYPE(AttachmentType.PNG);
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return TYPE(AttachmentType.JPEG);
  if (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a') return TYPE(AttachmentType.GIF);
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return TYPE(AttachmentType.WEBP);
  if (isBitmap(bytes)) return TYPE(AttachmentType.BMP);
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return TYPE(AttachmentType.TIFF);
  if (ascii(bytes, 4, 8) === 'ftyp') return sniffFtyp(bytes);
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return sniffEbml(bytes);
  if (ascii(bytes, 0, 5) === '%PDF-') return TYPE(AttachmentType.PDF);
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return sniffZip(bytes);
  if (isCompoundFile(bytes)) return sniffCompound(bytes, allowedTypes);
  if (isExecutable(bytes)) return DENIED;
  return sniffText(bytes);
}

const isBitmap = (bytes: Uint8Array): boolean =>
  ascii(bytes, 0, 2) === 'BM' && bytes.length >= 18 && BMP_HEADER_SIZES.has(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(14, true));

/**
 * An ISO-BMFF file by the brands of its `ftyp` box: AVIF when its major brand is one, or a generic one with AVIF among the compatible ones (ADR-0166 §2); HEIC when its major brand is HEIF (as before ADR-0123), mp4 when its major or a compatible brand is an ISO
 * video one, and nothing else. A file that lists a HEIF brand among its compatible ones is an image of another kind, never an mp4; QuickTime is refused.
 */
function sniffFtyp(bytes: Uint8Array): SniffedContent {
  const major = ascii(bytes, 8, 12);
  const boxSize = bytes.length >= 4 ? new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) : 0;
  const compatible: string[] = [];
  for (let at = 16; at + 4 <= Math.min(boxSize, bytes.length, 16 + 4 * 64); at += 4) compatible.push(ascii(bytes, at, at + 4));
  if (AVIF_BRANDS.has(major) || (GENERIC_HEIF_BRANDS.has(major) && compatible.some((brand) => AVIF_BRANDS.has(brand)))) return TYPE(AttachmentType.AVIF);
  if (HEIF_BRANDS.has(major)) return TYPE(AttachmentType.HEIC);
  if (major === 'qt  ') return UNKNOWN;
  if (compatible.some((brand) => HEIF_BRANDS.has(brand))) return UNKNOWN;
  return MP4_BRANDS.has(major) || compatible.some((brand) => MP4_BRANDS.has(brand)) ? TYPE(AttachmentType.MP4) : UNKNOWN;
}

/** An EBML variable-length integer at `at`: its length in bytes and its value without the length marker; `undefined` when it does not fit before `end`. */
function ebmlNumber(bytes: Uint8Array, at: number, end: number): { readonly length: number; readonly value: number } | undefined {
  const first = bytes[at];
  if (at >= end || first === undefined || first === 0) return undefined;
  const length = Math.clz32(first) - 23; // 1 for 1xxxxxxx ... 8 for 00000001
  if (at + length > end) return undefined;
  let value = first & (0xff >> length);
  for (let i = 1; i < length; i += 1) value = value * 256 + (bytes[at + i] ?? 0);
  return { length, value };
}

/**
 * A Matroska family file by the `DocType` of its EBML header (ADR-0123 §4): webm, or nothing (a Matroska that is not webm stays refused). The header is walked
 * element by element, never past its own size nor past its first bytes.
 */
function sniffEbml(bytes: Uint8Array): SniffedContent {
  const limit = Math.min(bytes.length, EBML_HEADER_LIMIT);
  const headerSize = ebmlNumber(bytes, 4, limit);
  if (headerSize === undefined) return UNKNOWN;
  const end = Math.min(limit, 4 + headerSize.length + headerSize.value);
  let at = 4 + headerSize.length;
  while (at < end) {
    const id = ebmlNumber(bytes, at, end);
    if (id === undefined || id.length > 4) return UNKNOWN;
    const size = ebmlNumber(bytes, at + id.length, end);
    if (size === undefined) return UNKNOWN;
    const data = at + id.length + size.length;
    if (bytes[at] === 0x42 && bytes[at + 1] === 0x82 && id.length === 2) {
      let to = data + size.value;
      if (to > end) return UNKNOWN;
      while (to > data && bytes[to - 1] === 0) to -= 1; // a string of EBML may be padded with NUL
      return ascii(bytes, data, to) === 'webm' ? TYPE(AttachmentType.WEBM) : UNKNOWN;
    }
    at = data + size.value;
  }
  return UNKNOWN;
}

/**
 * A compound file: an installer (msi) or an Office document of before 2007, denied, unless it is one of the two an installation may add:
 * - a Microsoft Project file (ADR-0162 §2), by the properties and the data of one version at its root (9: Project 2000-2003, 12: 2007, 14: 2010 and later). It
 *   may carry macros: that is why it is an extra type;
 * - an Excel workbook of before 2007 (ADR-0180), which says apart when its macros could not be ruled out, and is denied when it cannot be checked. Where the installation does not
 *   take it nothing is checked, and so nothing is ruled out: it is refused all the same, without the time a large file made on purpose would need.
 */
function sniffCompound(bytes: Uint8Array, allowedTypes: readonly AttachmentType[]): SniffedContent {
  const file = readCompoundFile(bytes);
  const { entries } = file;
  const names = new Set(entries.filter((entry) => entry.atRoot).map((entry) => entry.name));
  if (names.has('\u0001CompObj') && ['9', '12', '14'].some((version) => names.has(`Props${version}`) && names.has(`   1${version}`))) return TYPE(AttachmentType.MPP);
  if (!isExcelWorkbook(entries)) return DENIED;
  const macros = allowedTypes.includes(AttachmentType.XLS) ? excelMacrosOf(file, macrosOfOfficeFile) : 'NOT_RULED_OUT';
  if (macros === 'UNREADABLE') return DENIED;
  return macros === 'NONE' ? TYPE(AttachmentType.XLS) : { kind: 'MACROS', type: AttachmentType.XLS };
}

/** An Office file of today embedded in a workbook: only one that `sniffZip` knows is clean, since it denies those with macros and does not know the rest. */
function macrosOfOfficeFile(bytes: Uint8Array): ExcelMacros {
  const sniffed = sniffZip(bytes);
  if (sniffed.kind === 'DENIED') return 'NOT_RULED_OUT';
  return sniffed.kind === 'TYPE' && sniffed.type !== AttachmentType.ZIP ? 'NONE' : 'UNREADABLE';
}

function isExecutable(bytes: Uint8Array): boolean {
  return (
    ascii(bytes, 0, 2) === 'MZ' || // Windows: exe, dll, scr, com of today
    startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
    startsWith(bytes, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(bytes, [0xfe, 0xed, 0xfa, 0xcf]) || startsWith(bytes, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe]) || // Mach-O
    startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe]) || // Mach-O universal, Java class
    (bytes.length >= 512 && ascii(bytes, bytes.length - 512, bytes.length - 508) === 'koly') // dmg
  );
}

/** Text from its UTF-8 bytes, without the mark some programs write first; it throws for bytes that are not UTF-8. */
const utf8Of = (bytes: Uint8Array): string => new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly localOffset: number;
}

/** The entries of a zip, from its central directory; `undefined` for a zip this cannot read (it is then UNKNOWN, never trusted). */
function zipEntries(bytes: Uint8Array): ZipEntry[] | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) return undefined;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) return undefined;
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    if (at + 46 + nameLength > bytes.length) return undefined;
    entries.push({
      name: Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString('utf8'),
      method: view.getUint16(at + 10, true),
      compressedSize: view.getUint32(at + 20, true),
      localOffset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The text of one small entry (at most 1 MiB once inflated), or `undefined` when it cannot be read or is not UTF-8. */
function readEntry(bytes: Uint8Array, entry: ZipEntry): string | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localOffset;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== 0x04034b50) return undefined;
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) return undefined;
  try {
    if (entry.method === 0) return utf8Of(data);
    if (entry.method === 8) return utf8Of(inflateRawSync(data, { maxOutputLength: 1024 * 1024 }));
  } catch {
    return undefined;
  }
  return undefined;
}

const OPEN_DOCUMENT: Readonly<Record<string, AttachmentType>> = {
  'application/vnd.oasis.opendocument.text': AttachmentType.ODT,
  'application/vnd.oasis.opendocument.spreadsheet': AttachmentType.ODS,
  'application/vnd.oasis.opendocument.presentation': AttachmentType.ODP,
};

const CONTENT_TYPES = '[Content_Types].xml';

/**
 * What an Office file declares about its parts, which is what says it has macros; `undefined` when it is not written in the plain way Office programs do:
 * once, in UTF-8, and without entities or letters given by their number. A reader of XML understands the other ways, so a file could hide its macros in one.
 */
function contentTypesOf(bytes: Uint8Array, lists: readonly ZipEntry[]): string | undefined {
  const [list] = lists;
  const xml = list === undefined || lists.length > 1 ? undefined : readEntry(bytes, list);
  if (xml === undefined || xml.includes('\0') || /<!DOCTYPE|&#/i.test(xml)) return undefined;
  const encoding = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([^"']*)["']/i.exec(xml)?.[1];
  return encoding === undefined || encoding.toLowerCase() === 'utf-8' ? xml : undefined;
}

/** A zip: a Java or Android archive (denied), an OpenDocument or Office file (without macros), or any other zip. */
function sniffZip(bytes: Uint8Array): SniffedContent {
  const entries = zipEntries(bytes);
  if (entries === undefined) return UNKNOWN;
  const names = new Set(entries.map((entry) => entry.name));
  if (names.has('META-INF/MANIFEST.MF') || names.has('AndroidManifest.xml') || names.has('classes.dex') || entries.some((entry) => entry.name.endsWith('.class'))) return DENIED;
  if (entries.some((entry) => /(^|\/)vbaProject\.bin$/i.test(entry.name) || /(^|\/)vbaData\.xml$/i.test(entry.name))) return DENIED;

  const lists = entries.filter((entry) => entry.name.toLowerCase() === CONTENT_TYPES.toLowerCase());
  const mimetype = entries.find((entry) => entry.name === 'mimetype');
  if (mimetype !== undefined) {
    if (lists.length > 0) return UNKNOWN; // an Office file as well: taking it for an OpenDocument would leave its macros unseen
    const declared = readEntry(bytes, mimetype)?.trim();
    const type = declared === undefined ? undefined : OPEN_DOCUMENT[declared];
    if (type === undefined) return UNKNOWN;
    return entries.some((entry) => entry.name.startsWith('Basic/') || entry.name.startsWith('Scripts/')) ? DENIED : TYPE(type); // OpenDocument macros
  }

  if (names.has(CONTENT_TYPES)) {
    const xml = contentTypesOf(bytes, lists);
    if (xml === undefined) return UNKNOWN;
    if (/macroEnabled|vbaProject/i.test(xml)) return DENIED;
    if (names.has('word/document.xml')) return TYPE(AttachmentType.DOCX);
    if (names.has('xl/workbook.xml')) return TYPE(AttachmentType.XLSX);
    if (names.has('ppt/presentation.xml')) return TYPE(AttachmentType.PPTX);
    return UNKNOWN;
  }
  return TYPE(AttachmentType.ZIP);
}

const MARKUP = /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<script[\s>]|<iframe[\s>]|<object[\s>]|<embed[\s>]|<svg[\s>:]/i;
const HEADER_LINE = /^[!-9;-~]+:[ \t]/; // RFC 5322: a field name of printable characters but the colon, then the colon
const EMAIL_FIELDS = /^(from|to|date|subject|message-id|received|return-path|mime-version|delivered-to|reply-to|cc):/i;

/** UTF-8 text with no NUL and few control characters; `#!` scripts and HTML or SVG markup are denied whatever the name. */
function sniffText(bytes: Uint8Array): SniffedContent {
  let text: string;
  try {
    text = utf8Of(bytes);
  } catch {
    return UNKNOWN;
  }
  // eslint-disable-next-line no-control-regex -- the control characters are what is looked for
  if (/[\u0000-\u0008\u000e-\u001a\u001c-\u001f\u007f]/.test(text)) return UNKNOWN; // binary, or text with controls no person typed
  const start = text.trimStart();
  if (start.startsWith('#!')) return DENIED;
  if (MARKUP.test(text.slice(0, 64 * 1024))) return DENIED;
  const lines = start.split(/\r?\n/, 20);
  const head = lines.slice(0, lines.findIndex((line) => line === '') < 0 ? lines.length : lines.findIndex((line) => line === ''));
  const looksLikeEmail = head.length > 0 && head.every((line) => HEADER_LINE.test(line) || /^[ \t]/.test(line)) && head.some((line) => EMAIL_FIELDS.test(line));
  return { kind: 'TEXT', looksLikeEmail };
}
