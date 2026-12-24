import { crc32, deflateRawSync } from 'node:zlib';

/** A zip with these entries, the first ones stored and the rest deflated (as Office and OpenDocument write them): enough for a content sniffer to read. */
export function zipOf(entries: ReadonlyArray<readonly [name: string, content: string]>, options: { readonly storedFirst?: boolean } = {}): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  entries.forEach(([name, content], index) => {
    const raw = Buffer.from(content, 'utf8');
    const stored = options.storedFirst === true && index === 0;
    const data = stored ? raw : deflateRawSync(raw);
    const nameBytes = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(stored ? 0 : 8, 10);
    header.writeUInt32LE(crc32(raw), 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(raw.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  });
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const ooxml = (main: string, contentType: string, extra: ReadonlyArray<readonly [string, string]> = []): Buffer =>
  zipOf([
    ['[Content_Types].xml', `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${main}" ContentType="${contentType}"/></Types>`],
    ['_rels/.rels', '<Relationships/>'],
    [main, '<doc/>'],
    ...extra,
  ]);

const odf = (mimetype: string, extra: ReadonlyArray<readonly [string, string]> = []): Buffer =>
  zipOf([['mimetype', mimetype], ['content.xml', '<office:document-content/>'], ['META-INF/manifest.xml', '<manifest/>'], ...extra], { storedFirst: true });

/**
 * A compound file ([MS-CFB]) with these entries at its root: a name that starts with three spaces is a storage, any other a stream. `fillerSectors`: sectors of
 * 512 bytes before the directory; past about 7 MB the file allocation table no longer fits in the header, as in a large project.
 */
export const compoundOf = (names: readonly string[], fillerSectors = 0): Buffer => {
  const SECTOR = 512;
  const [FREE, END, FAT, DIFAT] = [0xffffffff, 0xfffffffe, 0xfffffffd, 0xfffffffc];
  const directorySectors = Math.ceil((names.length + 1) / 4);
  let [fatSectors, difatSectors] = [1, 0];
  for (;;) {
    const needed = Math.ceil((fillerSectors + directorySectors + fatSectors + difatSectors) / 128);
    const extra = Math.max(0, Math.ceil((needed - 109) / 127));
    if (needed === fatSectors && extra === difatSectors) break;
    [fatSectors, difatSectors] = [needed, extra];
  }
  const firstFat = fillerSectors + directorySectors;
  const firstDifat = firstFat + fatSectors;
  const file = Buffer.alloc((1 + firstDifat + difatSectors) * SECTOR);
  const sector = (index: number): number => (index + 1) * SECTOR;

  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(file);
  file.writeUInt16LE(0x3e, 24);
  file.writeUInt16LE(3, 26);
  file.writeUInt16LE(0xfffe, 28);
  file.writeUInt16LE(9, 30);
  file.writeUInt16LE(6, 32);
  file.writeUInt32LE(fatSectors, 44);
  file.writeUInt32LE(fillerSectors, 48);
  file.writeUInt32LE(4096, 56);
  file.writeUInt32LE(END, 60);
  file.writeUInt32LE(difatSectors === 0 ? END : firstDifat, 68);
  file.writeUInt32LE(difatSectors, 72);
  for (let i = 0; i < 109; i += 1) file.writeUInt32LE(i < fatSectors ? firstFat + i : FREE, 76 + i * 4);
  for (let d = 0; d < difatSectors; d += 1) {
    const at = sector(firstDifat + d);
    for (let i = 0; i < 127; i += 1) {
      const index = 109 + d * 127 + i;
      file.writeUInt32LE(index < fatSectors ? firstFat + index : FREE, at + i * 4);
    }
    file.writeUInt32LE(d + 1 < difatSectors ? firstDifat + d + 1 : END, at + 127 * 4);
  }
  for (let i = 0; i < fatSectors * 128; i += 1) {
    const next = i < fillerSectors ? END : i < firstFat ? (i + 1 < firstFat ? i + 1 : END) : i < firstDifat ? FAT : i < firstDifat + difatSectors ? DIFAT : FREE;
    file.writeUInt32LE(next, sector(firstFat) + i * 4);
  }
  const entry = (index: number, name: string, type: number, right: number, child: number): void => {
    const at = sector(fillerSectors) + index * 128;
    file.write(name, at, 'utf16le');
    file.writeUInt16LE((name.length + 1) * 2, at + 64);
    file.writeUInt8(type, at + 66);
    file.writeUInt32LE(FREE, at + 68);
    file.writeUInt32LE(right, at + 72);
    file.writeUInt32LE(child, at + 76);
  };
  entry(0, 'Root Entry', 5, FREE, names.length === 0 ? FREE : 1);
  names.forEach((name, i) => entry(i + 1, name, name.startsWith('   ') ? 1 : 2, i + 1 < names.length ? i + 2 : FREE, FREE));
  return file;
};

/** What Microsoft Project writes at the root of an .mpp: 9 is Project 2000-2003, 12 is 2007 and 14 is 2010 and later. */
export const projectEntries = (version: 9 | 12 | 14): readonly string[] => ['\u0001CompObj', '\u0005SummaryInformation', '\u0005DocumentSummaryInformation', `   1${version}`, `   2${version}`, `Props${version}`];

/** The smallest files of each kind a test needs: the signature (or the structure) is what counts, not a renderable picture. */
export const FILES = {
  png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('IHDR fake png body')]),
  jpeg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF fake jpeg')]),
  gif: Buffer.from('GIF89a fake gif body'),
  webp: Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 fake')]),
  heic: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.from('fake heic body')]),
  avif: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypavif'), Buffer.from('fake avif body')]),
  bmp: Buffer.concat([Buffer.from('BM'), Buffer.from([0x46, 0, 0, 0, 0, 0, 0, 0, 0x36, 0, 0, 0, 0x28, 0, 0, 0]), Buffer.from('fake bitmap body')]),
  tiff: Buffer.concat([Buffer.from('II'), Buffer.from([0x2a, 0, 8, 0, 0, 0]), Buffer.from('fake tiff body')]),
  pdf: Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n'),
  text: Buffer.from('Order 1042 failed at checkout.\nRetry did not help.\n'),
  csv: Buffer.from('order,amount\n1042,19.990\n'),
  eml: Buffer.from('From: Jane <jane@example.test>\r\nTo: support@example.test\r\nSubject: Invoice\r\nDate: Mon, 5 Oct 2026 10:00:00 +0000\r\n\r\nPlease see attached.\r\n'),
  docx: ooxml('word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'),
  xlsx: ooxml('xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'),
  pptx: ooxml('ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'),
  docm: ooxml('word/document.xml', 'application/vnd.ms-word.document.macroEnabled.main+xml', [['word/vbaProject.bin', 'macro']]),
  xlsm: ooxml('xl/workbook.xml', 'application/vnd.ms-excel.sheet.macroEnabled.main+xml'),
  odt: odf('application/vnd.oasis.opendocument.text'),
  ods: odf('application/vnd.oasis.opendocument.spreadsheet'),
  odp: odf('application/vnd.oasis.opendocument.presentation'),
  odtWithMacros: odf('application/vnd.oasis.opendocument.text', [['Basic/Standard/Module1.xml', '<script/>']]),
  zip: zipOf([['notes/readme.txt', 'hello']]),
  jar: zipOf([['META-INF/MANIFEST.MF', 'Main-Class: App'], ['App.class', 'cafebabe']]),
  apk: zipOf([['AndroidManifest.xml', 'binary xml'], ['classes.dex', 'dex']]),
  exe: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0x90), Buffer.from('This program cannot be run in DOS mode')]),
  elf: Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]), Buffer.alloc(32)]),
  msi: Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]),
  dmg: Buffer.concat([Buffer.alloc(1024, 0x11), Buffer.from('koly'), Buffer.alloc(508)]),
  shell: Buffer.from('#!/bin/sh\nrm -rf /\n'),
  html: Buffer.from('<!DOCTYPE html><html><body><script>alert(1)</script></body></html>'),
  svg: Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'),
  binary: Buffer.from([0x00, 0x01, 0x02, 0x03, 0xfe, 0xfd]),
} as const;
