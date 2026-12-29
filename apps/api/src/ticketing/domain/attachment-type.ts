import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AttachmentTypeNotAllowedError } from './ticketing.errors.js';

/** The types a file of a message may have (ADR-0049 §3; the images, ADR-0166), detected by their content. `zip`, `mpp` (ADR-0162) and `xls` (ADR-0180) only when the installation adds them (`ATTACHMENT_EXTRA_TYPES`). */
export const AttachmentType = {
  PNG: 'png',
  JPEG: 'jpeg',
  GIF: 'gif',
  WEBP: 'webp',
  HEIC: 'heic',
  BMP: 'bmp',
  TIFF: 'tiff',
  AVIF: 'avif',
  PDF: 'pdf',
  TXT: 'txt',
  CSV: 'csv',
  LOG: 'log',
  DOCX: 'docx',
  XLSX: 'xlsx',
  PPTX: 'pptx',
  ODT: 'odt',
  ODS: 'ods',
  ODP: 'odp',
  EML: 'eml',
  WEBM: 'webm',
  MP4: 'mp4',
  ZIP: 'zip',
  MPP: 'mpp',
  XLS: 'xls',
} as const;
export type AttachmentType = (typeof AttachmentType)[keyof typeof AttachmentType];
export const ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze(Object.values(AttachmentType));

/**
 * What an installation may add to the allowlist, under its own responsibility: archives, Microsoft Project files, which may carry macros (ADR-0162 §2), and Excel
 * workbooks of before 2007, taken only without them (ADR-0180).
 */
export const EXTRA_ATTACHMENT_TYPES = [AttachmentType.ZIP, AttachmentType.MPP, AttachmentType.XLS] as const;
export type ExtraAttachmentType = (typeof EXTRA_ATTACHMENT_TYPES)[number];

/** The allowlist of every installation (ADR-0049 §3): images, PDF, text, Office and OpenDocument without macros, attached e-mail, and webm and mp4 videos (ADR-0123 §4). */
export const DEFAULT_ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze(ATTACHMENT_TYPES.filter((type) => !(EXTRA_ATTACHMENT_TYPES as readonly AttachmentType[]).includes(type)));

/** The media type each one is served as. Text types are served as text: never HTML, whatever a browser would guess (`nosniff`). */
export const MEDIA_TYPE_OF: Readonly<Record<AttachmentType, string>> = Object.freeze({
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  avif: 'image/avif',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  eml: 'message/rfc822',
  webm: 'video/webm',
  mp4: 'video/mp4',
  zip: 'application/zip',
  mpp: 'application/vnd.ms-project',
  xls: 'application/vnd.ms-excel',
});

/** The raster images a message we write, a signature or a quick reply may show in place (ADR-0087 §2): the ones the mail programs that receive them draw. */
export const INLINE_ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze([AttachmentType.PNG, AttachmentType.JPEG, AttachmentType.GIF, AttachmentType.WEBP]);

/** The raster images a browser shows: the only ones served inline, for the previews of the panel (ADR-0049 §4, ADR-0166 §2). HEIC and TIFF are kept as files (few browsers draw them). */
export const PREVIEWABLE_ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze([...INLINE_ATTACHMENT_TYPES, AttachmentType.BMP, AttachmentType.AVIF]);

/** The images of the list. ADR-0166 §1: a name that says another one of them does not refuse the file; the content says which one it is. */
const IMAGE_ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze([...PREVIEWABLE_ATTACHMENT_TYPES, AttachmentType.HEIC, AttachmentType.TIFF]);

/**
 * The videos the panel and the widget play in the page (ADR-0123 §5): from a blob of the whole download, never served inline, so they stay apart from the inline
 * images above (a markdown body, a signature or a canned response never shows one).
 */
export const PLAYABLE_ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze([AttachmentType.WEBM, AttachmentType.MP4]);

/** The extensions a file of each type may carry, the usual one first: a name that says another type is refused (ADR-0049 §3), unless both are images (ADR-0166 §1). */
export const ATTACHMENT_EXTENSIONS: Readonly<Record<AttachmentType, readonly string[]>> = {
  png: ['png'],
  jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'],
  gif: ['gif'],
  webp: ['webp'],
  heic: ['heic', 'heif'],
  bmp: ['bmp', 'dib'],
  tiff: ['tif', 'tiff'],
  avif: ['avif'],
  pdf: ['pdf'],
  txt: ['txt', 'text'],
  csv: ['csv'],
  log: ['log'],
  docx: ['docx'],
  xlsx: ['xlsx'],
  pptx: ['pptx'],
  odt: ['odt'],
  ods: ['ods'],
  odp: ['odp'],
  eml: ['eml'],
  webm: ['webm'],
  mp4: ['mp4', 'm4v'],
  zip: ['zip'],
  mpp: ['mpp'],
  xls: ['xls'],
};

/**
 * Always refused, even if the installation adds them (ADR-0049 §3): executables and scripts, documents with macros, HTML and SVG (they run code in a
 * browser), plus the names that are the same thing under another extension (`htm`, `mjs`, `hta`, `dll`...).
 */
export const ALWAYS_DENIED_EXTENSIONS: ReadonlySet<string> = new Set([
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'js', 'jar', 'apk', 'dmg', 'sh', 'docm', 'xlsm', 'pptm', 'html', 'svg',
  'htm', 'xhtml', 'shtml', 'svgz', 'mjs', 'cjs', 'jse', 'vbe', 'wsf', 'wsh', 'hta', 'pif', 'cpl', 'msc', 'msp', 'dll', 'psm1', 'ps1xml', 'lnk', 'reg', 'dotm', 'xltm', 'potm', 'ppsm', 'xlam', 'ppam',
]);

/**
 * What the bytes of a file are, as the content sniffer read them (no extension, no declared type):
 * - `TYPE`: one of the types above, recognized by its signature or its structure (an Office document by its parts);
 * - `TEXT`: UTF-8 text with no sign of markup or of a script; which text type it is, the extension says (`txt`, `csv`, `log`, `eml`);
 * - `MACROS`: one of the types above whose macros could not be ruled out (ADR-0180: an Excel workbook of before 2007 that has them, or a password that hides them);
 * - `DENIED`: something that runs (an executable, a script, an installer, a document with macros, HTML or SVG), refused whatever its name;
 * - `UNKNOWN`: nothing on the allowlist.
 */
export type SniffedContent =
  | { readonly kind: 'TYPE'; readonly type: AttachmentType }
  | { readonly kind: 'TEXT'; readonly looksLikeEmail: boolean }
  | { readonly kind: 'MACROS'; readonly type: AttachmentType }
  | { readonly kind: 'DENIED' }
  | { readonly kind: 'UNKNOWN' };

/** The extension a name claims, lower case: none without a dot, with only a leading one (`.bashrc`) or with a trailing one, and then the content decides. */
export const attachmentExtensionOf = (filename: string): string | undefined => {
  const dot = filename.lastIndexOf('.');
  return dot <= 0 || dot === filename.length - 1 ? undefined : filename.slice(dot + 1).toLowerCase();
};
const extensionOf = attachmentExtensionOf;

/** ADR-0166 §1: whether the content is an image and the name claims another image of the list (`image.png` with the bytes of a JPEG, as some mail programs send them). */
const isImageUnderAnotherName = (type: AttachmentType, extension: string): boolean =>
  IMAGE_ATTACHMENT_TYPES.includes(type) && !ATTACHMENT_EXTENSIONS[type].includes(extension) && IMAGE_ATTACHMENT_TYPES.some((image) => ATTACHMENT_EXTENSIONS[image].includes(extension));

/** ADR-0166 §1: the name a file is kept under: an image whose name says another image takes the usual extension of what it is; any other name is kept as it came. */
export function attachmentNameOfType(filename: string, type: AttachmentType): string {
  const extension = extensionOf(filename);
  if (extension === undefined || !isImageUnderAnotherName(type, extension)) return filename;
  return `${filename.slice(0, -extension.length)}${ATTACHMENT_EXTENSIONS[type][0] ?? extension}`;
}

const TEXT_TYPES: Readonly<Record<string, AttachmentType>> = { txt: 'txt', text: 'txt', csv: 'csv', log: 'log', eml: 'eml' };

/** What a name claims, for the logs: the type of the list its extension belongs to, `NONE` without an extension, `OTHER` for any other (never the extension itself). */
export function claimedTypeOf(filename: string): AttachmentType | 'NONE' | 'OTHER' {
  const extension = extensionOf(filename);
  return extension === undefined ? 'NONE' : (ATTACHMENT_TYPES.find((type) => ATTACHMENT_EXTENSIONS[type].includes(extension)) ?? 'OTHER');
}

/**
 * The type of a file (ADR-0049 §3): by its content, checked against its name, on the allowlist of the installation. Refused (`ATTACHMENT_TYPE_NOT_ALLOWED`)
 * when the content is denied, when the name has an always-denied extension, when the name says another type than the content (`MISMATCH`), and when the type is
 * not allowed. A type that is allowed, with a name that agrees, is still refused when its macros could not be ruled out (`MACROS`, ADR-0180). An image whose name says another image is taken for what its bytes are (ADR-0166 §1; `attachmentNameOfType` names it). A text file takes its type from its extension (the bytes of a CSV and of a log are the same kind); without one it is plain text.
 */
export function classifyAttachment(sniffed: SniffedContent, filename: string, allowed: readonly AttachmentType[]): Result<AttachmentType, AttachmentTypeNotAllowedError> {
  const extension = extensionOf(filename);
  if (sniffed.kind === 'DENIED' || (extension !== undefined && ALWAYS_DENIED_EXTENSIONS.has(extension))) return Err(new AttachmentTypeNotAllowedError('DENIED'));
  let type: AttachmentType;
  switch (sniffed.kind) {
    case 'UNKNOWN':
      return Err(new AttachmentTypeNotAllowedError('NOT_ALLOWED'));
    case 'TYPE':
    case 'MACROS':
      if (extension !== undefined && !ATTACHMENT_EXTENSIONS[sniffed.type].includes(extension) && !isImageUnderAnotherName(sniffed.type, extension)) return Err(new AttachmentTypeNotAllowedError('MISMATCH'));
      type = sniffed.type;
      break;
    case 'TEXT': {
      const named = extension === undefined ? AttachmentType.TXT : TEXT_TYPES[extension];
      if (named === undefined) return Err(new AttachmentTypeNotAllowedError(ATTACHMENT_TYPES.some((t) => ATTACHMENT_EXTENSIONS[t].includes(extension as string)) ? 'MISMATCH' : 'NOT_ALLOWED'));
      if (named === AttachmentType.EML && !sniffed.looksLikeEmail) return Err(new AttachmentTypeNotAllowedError('MISMATCH'));
      type = named;
      break;
    }
  }
  if (!allowed.includes(type)) return Err(new AttachmentTypeNotAllowedError('NOT_ALLOWED'));
  return sniffed.kind === 'MACROS' ? Err(new AttachmentTypeNotAllowedError('MACROS')) : Ok(type);
}
