import { describe, expect, it } from 'vitest';
import { compoundFileOf, compoundOf, FILES, projectEntries, VBA_PROJECT, workbookStreamOf, XLS_SHEETS, xlsOf, xlsRecord, zipOf } from '../../../../test/support/files.js';
import type { CompoundNode } from '../../../../test/support/files.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { AttachmentType, attachmentNameOfType, classifyAttachment, DEFAULT_ATTACHMENT_TYPES, EXTRA_ATTACHMENT_TYPES, INLINE_ATTACHMENT_TYPES, MEDIA_TYPE_OF, PLAYABLE_ATTACHMENT_TYPES, PREVIEWABLE_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { AttachmentTypeNotAllowedError } from '../../domain/ticketing.errors.js';
import { sniffAttachment } from '../sniff-attachment.js';

const typeOf = (bytes: Uint8Array, filename: string, allowed = DEFAULT_ATTACHMENT_TYPES) => classifyAttachment(sniffAttachment(bytes, allowed), filename, allowed);
const reasonOf = (bytes: Uint8Array, filename: string, allowed = DEFAULT_ATTACHMENT_TYPES): string => expectErr(typeOf(bytes, filename, allowed), AttachmentTypeNotAllowedError).reason;

describe('the type of an attachment, by its content (ADR-0049 §3)', () => {
  it.each<[string, Buffer, string, AttachmentType]>([
    ['a PNG', FILES.png, 'screenshot.png', AttachmentType.PNG],
    ['a JPEG', FILES.jpeg, 'Foto del error.JPG', AttachmentType.JPEG],
    ['a GIF', FILES.gif, 'loop.gif', AttachmentType.GIF],
    ['a WebP', FILES.webp, 'banner.webp', AttachmentType.WEBP],
    ['a HEIC photo', FILES.heic, 'IMG_0001.HEIC', AttachmentType.HEIC],
    ['a PDF', FILES.pdf, 'factura.pdf', AttachmentType.PDF],
    ['plain text', FILES.text, 'pasos.txt', AttachmentType.TXT],
    ['a CSV', FILES.csv, 'orders.csv', AttachmentType.CSV],
    ['a log', FILES.text, 'server.log', AttachmentType.LOG],
    ['an attached e-mail', FILES.eml, 'reenviado.eml', AttachmentType.EML],
    ['a Word document', FILES.docx, 'contrato.docx', AttachmentType.DOCX],
    ['an Excel workbook', FILES.xlsx, 'ventas.xlsx', AttachmentType.XLSX],
    ['a PowerPoint deck', FILES.pptx, 'demo.pptx', AttachmentType.PPTX],
    ['an OpenDocument text', FILES.odt, 'carta.odt', AttachmentType.ODT],
    ['an OpenDocument spreadsheet', FILES.ods, 'cuentas.ods', AttachmentType.ODS],
    ['an OpenDocument presentation', FILES.odp, 'charla.odp', AttachmentType.ODP],
    ['text without an extension', FILES.text, 'README', AttachmentType.TXT],
  ])('accepts %s', (_, bytes, filename, type) => {
    expect(expectOk(typeOf(bytes, filename))).toBe(type);
  });

  it.each<[string, Buffer, string]>([
    ['a Windows executable, whatever it is called', FILES.exe, 'invoice.pdf'],
    ['a Linux executable', FILES.elf, 'tool'],
    ['an installer (compound file)', FILES.msi, 'setup.msi'],
    ['a disk image', FILES.dmg, 'app.dmg'],
    ['a Java archive', FILES.jar, 'library.zip'],
    ['an Android package', FILES.apk, 'app.zip'],
    ['a Word document with macros', FILES.docm, 'contrato.docx'],
    ['an Excel workbook declared with macros', FILES.xlsm, 'ventas.xlsx'],
    ['an OpenDocument with macros', FILES.odtWithMacros, 'carta.odt'],
    ['a shell script with a shebang', FILES.shell, 'notes.txt'],
    ['HTML', FILES.html, 'page.txt'],
    ['SVG', FILES.svg, 'logo.txt'],
    ['text named as a script', FILES.text, 'install.js'],
    ['text named as a PowerShell script', FILES.text, 'run.ps1'],
    ['a PNG named as an executable', FILES.png, 'image.exe'],
  ])('denies %s (DENIED)', (_, bytes, filename) => {
    expect(reasonOf(bytes, filename)).toBe('DENIED');
  });

  describe('an Office file that hides what it declares in the way it writes it', () => {
    const declaring = (main: string): string => `<?xml version="1.0" encoding="UTF-8"?><Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.${main}.main+xml"/></Types>`;
    const macros = declaring('ms-excel.sheet.macroEnabled');
    const clean = declaring('openxmlformats-officedocument.spreadsheetml.sheet');
    const workbook = (...lists: ReadonlyArray<readonly [name: string, content: string | Buffer]>): Buffer => zipOf([...lists, ['xl/workbook.xml', '<doc/>'], ['xl/renamed.bin', 'macro']]);
    const written = (content: string | Buffer): Buffer => workbook(['[Content_Types].xml', content]);
    const utf16 = (text: string): Buffer => Buffer.from(text, 'utf16le');

    it.each<[string, Buffer]>([
      ['in UTF-16', written(Buffer.concat([Buffer.from([0xff, 0xfe]), utf16(macros)]))],
      ['in UTF-16 of the other order', written(Buffer.concat([Buffer.from([0xff, 0xfe]), utf16(macros)]).swap16())],
      ['in UTF-16 without its mark', written(utf16(macros))],
      ['in another encoding, by its declaration', written(macros.replace('UTF-8', 'UTF-7').replace('macroEnabled', 'macro+AEU-nabled'))],
      ['in bytes that are not UTF-8', written(Buffer.from(macros.replace('macroEnabled', 'macro\u00c1\u0085nabled'), 'latin1'))],
      ['with a letter by its decimal number', written(macros.replace('macroEnabled', 'macro&#69;nabled'))],
      ['with a letter by its hexadecimal number', written(macros.replace('macroEnabled', 'macro&#x45;nabled'))],
      ['with an entity of its own', written(macros.replace('<Types>', '<!DOCTYPE Types [<!ENTITY e "Enabled">]><Types>').replace('macroEnabled', 'macro&e;'))],
      ['in a second list', workbook(['[Content_Types].xml', clean], ['[Content_Types].xml', macros])],
      ['in a second list named in lower case', workbook(['[Content_Types].xml', clean], ['[content_types].xml', macros])],
    ])('refuses it %s, though its macros are not seen (NOT_ALLOWED)', (_, bytes) => {
      expect(reasonOf(bytes, 'ventas.xlsx')).toBe('NOT_ALLOWED');
    });

    it('refuses one that says it is an OpenDocument too, by its name or embedded in a workbook of before 2007', () => {
      const both = workbook(['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], ['[Content_Types].xml', macros]);
      expect(reasonOf(both, 'ventas.xlsx')).toBe('NOT_ALLOWED');
      expect(reasonOf(both, 'ventas.ods')).toBe('NOT_ALLOWED');
      expect(reasonOf(xlsOf(undefined, [['MBD0001', [['Package', both]]]]), 'ventas.xls', [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.XLS])).toBe('DENIED');
    });

    it.each<[string, string]>([
      ['with the mark of UTF-8', `\ufeff${clean}`],
      ['without a declaration', clean.replace(/^<\?xml.*?\?>/, '')],
      ['with its declaration in lower case and single quotes', clean.replace('"UTF-8"', "'utf-8'")],
      ['with an ampersand in the name of a part', clean.replace('</Types>', '<Override PartName="/xl/a&amp;b.xml" ContentType="application/xml"/></Types>')],
    ])('still takes a workbook that writes it %s', (_, list) => {
      expect(expectOk(typeOf(written(list), 'ventas.xlsx'))).toBe(AttachmentType.XLSX);
    });
  });

  it.each<[string, Buffer, string]>([
    ['a PNG named as a PDF', FILES.png, 'factura.pdf'],
    ['a PDF named as a picture', FILES.pdf, 'foto.jpg'],
    ['a Word document named as a spreadsheet', FILES.docx, 'ventas.xlsx'],
    ['text named as a PDF', FILES.text, 'factura.pdf'],
    ['plain text named as an e-mail', FILES.text, 'mail.eml'],
  ])('refuses %s, whose name says another type (MISMATCH)', (_, bytes, filename) => {
    expect(reasonOf(bytes, filename)).toBe('MISMATCH');
  });

  it.each<[string, Buffer, string]>([
    ['binary data of no known type', FILES.binary, 'data.bin'],
    ['text of another kind', FILES.text, 'notes.md'],
    ['a plain zip, which an installation must add', FILES.zip, 'logs.zip'],
  ])('refuses %s (NOT_ALLOWED)', (_, bytes, filename) => {
    expect(reasonOf(bytes, filename)).toBe('NOT_ALLOWED');
  });

  it('accepts a zip once the installation adds it, and still denies the archives that run', () => {
    const withZip = [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.ZIP];
    expect(expectOk(typeOf(FILES.zip, 'logs.zip', withZip))).toBe(AttachmentType.ZIP);
    expect(reasonOf(FILES.jar, 'library.zip', withZip)).toBe('DENIED');
  });

  it('never trusts a zip it cannot read', () => {
    expect(reasonOf(FILES.docx.subarray(0, FILES.docx.length - 30), 'contrato.docx')).toBe('NOT_ALLOWED');
  });
});

/** An ISO-BMFF file: its `ftyp` box with these brands, then a media box. */
const ftyp = (major: string, ...compatible: string[]): Buffer => {
  const body = Buffer.concat([Buffer.from('ftyp'), Buffer.from(major), Buffer.from([0, 0, 2, 0]), ...compatible.map((brand) => Buffer.from(brand))]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length + 4);
  return Buffer.concat([size, body, Buffer.from([0, 0, 0, 0x10]), Buffer.from('mdat'), Buffer.from('fake samples')]);
};

describe('a standard image, by its content (ADR-0166)', () => {
  it.each<[string, Buffer, string, AttachmentType]>([
    ['a bitmap', FILES.bmp, 'captura.bmp', AttachmentType.BMP],
    ['a little-endian TIFF', FILES.tiff, 'escaneo.tif', AttachmentType.TIFF],
    ['a big-endian TIFF', Buffer.concat([Buffer.from('MM'), Buffer.from([0, 0x2a, 0, 0, 0, 8]), Buffer.from('fake')]), 'escaneo.TIFF', AttachmentType.TIFF],
    ['an AVIF', FILES.avif, 'foto.avif', AttachmentType.AVIF],
    ['an AVIF whose major brand is the generic one of HEIF', ftyp('mif1', 'mif1', 'avif', 'miaf'), 'foto.avif', AttachmentType.AVIF],
    ['a HEIC whose major brand is the generic one', ftyp('mif1', 'mif1', 'heic'), 'foto.heic', AttachmentType.HEIC],
  ])('accepts %s', (_, bytes, filename, type) => {
    expect(expectOk(typeOf(bytes, filename))).toBe(type);
  });

  it.each<[string, Buffer, string, AttachmentType]>([
    ['a JPEG', FILES.jpeg, 'image.png', AttachmentType.JPEG],
    ['a bitmap', FILES.bmp, 'image.png', AttachmentType.BMP],
    ['a PNG', FILES.png, 'image001.jpg', AttachmentType.PNG],
    ['a GIF', FILES.gif, 'image.PNG', AttachmentType.GIF],
    ['a TIFF', FILES.tiff, 'image.jpeg', AttachmentType.TIFF],
    ['a HEIC photo', FILES.heic, 'IMG_0001.JPG', AttachmentType.HEIC],
  ])('takes %s named as another image for what its bytes are', (_, bytes, filename, type) => {
    expect(expectOk(typeOf(bytes, filename))).toBe(type);
  });

  it.each<[string, Buffer, string, string]>([
    ['a bitmap named as a PDF', FILES.bmp, 'factura.pdf', 'MISMATCH'],
    ['text that starts like a bitmap named as an image', Buffer.from('BMW quote for the fleet, due on Friday.\n'), 'image.png', 'MISMATCH'],
    ['SVG named as a PNG', FILES.svg, 'image.png', 'DENIED'],
    ['a PNG named as an SVG', FILES.png, 'image.svg', 'DENIED'],
    ['a PNG where the installation does not take PNG', FILES.png, 'image.jpg', 'NOT_ALLOWED'],
  ])('still refuses %s', (_, bytes, filename, reason) => {
    expect(reasonOf(bytes, filename, reason === 'NOT_ALLOWED' ? [AttachmentType.JPEG] : DEFAULT_ATTACHMENT_TYPES)).toBe(reason);
  });

  it('keeps text that starts like a bitmap as the text it is', () => {
    expect(expectOk(typeOf(Buffer.from('BMW quote for the fleet, due on Friday.\n'), 'nota.txt'))).toBe(AttachmentType.TXT);
  });

  it.each<[string, AttachmentType, string]>([
    ['image.png', AttachmentType.JPEG, 'image.jpg'],
    ['Captura del error.PNG', AttachmentType.BMP, 'Captura del error.bmp'],
    ['image001.jpg', AttachmentType.PNG, 'image001.png'],
    ['foto.JPEG', AttachmentType.JPEG, 'foto.JPEG'],
    ['escaneo.tiff', AttachmentType.TIFF, 'escaneo.tiff'],
    ['captura', AttachmentType.PNG, 'captura'],
    ['server.log', AttachmentType.LOG, 'server.log'],
    ['correo-original.html.txt', AttachmentType.TXT, 'correo-original.html.txt'],
  ])('names %s, a %s, as %s', (filename, type, named) => {
    expect(attachmentNameOfType(filename, type)).toBe(named);
  });

  it('previews what a browser draws, and keeps the images of a written message to the four every mail program draws', () => {
    expect(PREVIEWABLE_ATTACHMENT_TYPES).toEqual([...INLINE_ATTACHMENT_TYPES, AttachmentType.BMP, AttachmentType.AVIF]);
    expect(INLINE_ATTACHMENT_TYPES).toEqual([AttachmentType.PNG, AttachmentType.JPEG, AttachmentType.GIF, AttachmentType.WEBP]);
    expect([MEDIA_TYPE_OF.bmp, MEDIA_TYPE_OF.tiff, MEDIA_TYPE_OF.avif]).toEqual(['image/bmp', 'image/tiff', 'image/avif']);
  });
});

/** The EBML header of a Matroska family file (`1A 45 DF A3`) with this `DocType`, then the start of its segment: what a browser's MediaRecorder writes first. */
const ebml = (docType: string): Buffer => {
  const element = (id: number[], data: Buffer): Buffer => Buffer.concat([Buffer.from(id), Buffer.from([0x80 | data.length]), data]);
  const header = Buffer.concat([
    element([0x42, 0x86], Buffer.from([1])), // EBMLVersion
    element([0x42, 0xf7], Buffer.from([1])), // EBMLReadVersion
    element([0x42, 0xf2], Buffer.from([4])), // EBMLMaxIDLength
    element([0x42, 0xf3], Buffer.from([8])), // EBMLMaxSizeLength
    element([0x42, 0x82], Buffer.from(docType)), // DocType
    element([0x42, 0x87], Buffer.from([4])), // DocTypeVersion
    element([0x42, 0x85], Buffer.from([2])), // DocTypeReadVersion
  ]);
  return Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80 | header.length]), header, Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff]), Buffer.from('fake clusters')]);
};

describe('a video attachment, by its content (ADR-0123 §4)', () => {
  it.each<[string, Buffer, string, AttachmentType]>([
    ['a webm recording', ebml('webm'), 'grabacion-de-pantalla.webm', AttachmentType.WEBM],
    ['an mp4 of the isom brand', ftyp('isom', 'isom', 'iso2', 'avc1', 'mp41'), 'clip.mp4', AttachmentType.MP4],
    ['an mp4 of the mp42 brand', ftyp('mp42', 'mp42', 'isom'), 'Clip.MP4', AttachmentType.MP4],
    ['an mp4 named m4v', ftyp('mp41', 'mp41'), 'clip.m4v', AttachmentType.MP4],
    ['an mp4 of another major brand that lists an ISO one', ftyp('M4V ', 'M4V ', 'mp42', 'isom'), 'clip.mp4', AttachmentType.MP4],
    ['a DASH mp4', ftyp('dash', 'iso6', 'mp41'), 'clip.mp4', AttachmentType.MP4],
    ['a HEIC photo that also lists an ISO brand', ftyp('heic', 'mif1', 'heic', 'isom'), 'IMG_0002.heic', AttachmentType.HEIC],
  ])('accepts %s', (_, bytes, filename, type) => {
    expect(expectOk(typeOf(bytes, filename))).toBe(type);
  });

  it.each<[string, Buffer, string]>([
    ['a Matroska video that is not webm', ebml('matroska'), 'video.webm'],
    ['an EBML header without a DocType', Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]), Buffer.from('rest')]), 'video.webm'],
    ['an EBML header cut short', ebml('webm').subarray(0, 12), 'video.webm'],
    ['a QuickTime movie', ftyp('qt  ', 'qt  '), 'clip.mov'],
    ['a QuickTime movie named as an mp4', ftyp('qt  ', 'qt  '), 'clip.mp4'],
    ['an ISO-BMFF file of no video brand', ftyp('3gp4', '3gp4'), 'clip.mp4'],
    ['an image that lists HEIF only after its major brand', ftyp('miaf', 'mif1', 'isom'), 'photo.mp4'],
  ])('refuses %s (NOT_ALLOWED)', (_, bytes, filename) => {
    expect(reasonOf(bytes, filename)).toBe('NOT_ALLOWED');
  });

  it.each<[string, Buffer, string]>([
    ['a webm named as an mp4', ebml('webm'), 'clip.mp4'],
    ['an mp4 named as a webm', ftyp('isom', 'isom'), 'clip.webm'],
    ['an mp4 named as a picture', ftyp('isom', 'isom'), 'clip.png'],
  ])('refuses %s, whose name says another type (MISMATCH)', (_, bytes, filename) => {
    expect(reasonOf(bytes, filename)).toBe('MISMATCH');
  });

  it('allows both in every channel, served as video, and plays them apart from the inline images', () => {
    expect(DEFAULT_ATTACHMENT_TYPES).toEqual(expect.arrayContaining([AttachmentType.WEBM, AttachmentType.MP4]));
    expect(MEDIA_TYPE_OF.webm).toBe('video/webm');
    expect(MEDIA_TYPE_OF.mp4).toBe('video/mp4');
    expect(PLAYABLE_ATTACHMENT_TYPES).toEqual([AttachmentType.WEBM, AttachmentType.MP4]);
    expect(INLINE_ATTACHMENT_TYPES).toEqual([AttachmentType.PNG, AttachmentType.JPEG, AttachmentType.GIF, AttachmentType.WEBP]);
  });
});

describe('a Microsoft Project file, by its content (ADR-0162 §2)', () => {
  const withProject = [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.MPP];
  const project = compoundOf(projectEntries(14));

  it.each<[string, Buffer, string]>([
    ['Project 2000-2003', compoundOf(projectEntries(9)), 'obra.mpp'],
    ['Project 2007', compoundOf(projectEntries(12)), 'obra.mpp'],
    ['Project 2010 and later', project, 'Programa Consolidado (21-12-26).MPP'],
    ['a large project, whose allocation table does not fit in the header', compoundOf(projectEntries(14), 16_000), 'obra.mpp'],
  ])('accepts %s once the installation adds it', (_, bytes, filename) => {
    expect(expectOk(typeOf(bytes, filename, withProject))).toBe(AttachmentType.MPP);
  });

  it('is an extra type: refused (NOT_ALLOWED) until the installation adds it', () => {
    expect(EXTRA_ATTACHMENT_TYPES).toEqual([AttachmentType.ZIP, AttachmentType.MPP, AttachmentType.XLS]);
    expect(DEFAULT_ATTACHMENT_TYPES).not.toContain(AttachmentType.MPP);
    expect(reasonOf(project, 'obra.mpp')).toBe('NOT_ALLOWED');
  });

  it('is served as a download: never inline and never played', () => {
    expect(MEDIA_TYPE_OF.mpp).toBe('application/vnd.ms-project');
    expect(INLINE_ATTACHMENT_TYPES).not.toContain(AttachmentType.MPP);
    expect(PLAYABLE_ATTACHMENT_TYPES).not.toContain(AttachmentType.MPP);
  });

  it.each<[string, Buffer]>([
    ['an installer', compoundOf(['\u0005SummaryInformation', '\u4840\u3b3f\u43f2'])],
    ['a Word document of before 2007', compoundOf(['\u0001CompObj', 'WordDocument', '1Table'])],
    ['a compound file with the properties of a project and nothing else of it', compoundOf(['Props14'])],
    ['a project whose parts are of two versions', compoundOf(['\u0001CompObj', '   112', 'Props14'])],
    ['a compound file cut short', project.subarray(0, 600)],
    ['a compound file with only its signature', FILES.msi],
  ])('still denies %s named .mpp (DENIED)', (_, bytes) => {
    expect(reasonOf(bytes, 'obra.mpp', withProject)).toBe('DENIED');
  });

  it('refuses an Excel workbook of before 2007 named .mpp, by its name where Excel is not taken and by what it is where it is', () => {
    const workbook = compoundOf(['\u0001CompObj', 'Workbook']); // it cannot be read as one
    expect(reasonOf(workbook, 'obra.mpp', withProject)).toBe('MISMATCH');
    expect(reasonOf(workbook, 'obra.mpp', [...withProject, AttachmentType.XLS])).toBe('DENIED');
  });

  it('denies one whose directory never ends, without hanging', () => {
    const looped = Buffer.from(compoundOf(['\u0001CompObj', 'a', 'b']));
    looped.writeUInt32LE(1, 512 + 3 * 128 + 72); // the last entry points back at the first
    const chain = Buffer.from(project);
    chain.writeUInt32LE(0, 512 + 2 * 512); // the sector of the directory is followed by itself
    expect(reasonOf(looped, 'obra.mpp', withProject)).toBe('DENIED');
    expect(reasonOf(chain, 'obra.mpp', withProject)).toBe('DENIED');
  });

  it('refuses a project named as something else (MISMATCH), and one named as an executable (DENIED)', () => {
    expect(reasonOf(project, 'factura.pdf', withProject)).toBe('MISMATCH');
    expect(reasonOf(FILES.pdf, 'obra.mpp', withProject)).toBe('MISMATCH');
    expect(reasonOf(project, 'obra.msi', withProject)).toBe('DENIED');
  });
});

describe('an Excel workbook of before 2007, by its content (ADR-0180)', () => {
  const withExcel = [...DEFAULT_ATTACHMENT_TYPES, AttachmentType.XLS];
  const { worksheet, chart, macroSheet, vbaModule } = XLS_SHEETS;
  const embedded = (...nodes: CompoundNode[]): CompoundNode => ['MBD0001A2B3', nodes];
  const book = (...sheets: Parameters<typeof workbookStreamOf>[0]): CompoundNode => ['Book', workbookStreamOf(sheets, { version: 5 })];
  const withPackage = (content: Buffer): Buffer => xlsOf([worksheet], [embedded(['Package', content])]);
  /** The end record of a ZIP64: the place of the list of entries is said in another record, and here only by a mark. */
  const zip64Of = (zip: Buffer): Buffer => {
    const copy = Buffer.from(zip);
    copy.writeUInt32LE(0xffffffff, copy.length - 22 + 16);
    return copy;
  };
  /** A worksheet, then a start and an end of their own, and after them a macro sheet: who stops at the first end never sees it. */
  const nestedGlobals = (): Buffer => {
    const plain = workbookStreamOf([worksheet]);
    const hidden = Buffer.concat([plain.subarray(0, 20), xlsRecord(0x000a), xlsRecord(0x0085, Buffer.from([0, 0, 0, 0, 0, macroSheet.listed, 1, 0, 0x4d]))]);
    const stream = Buffer.concat([plain.subarray(0, 34), hidden, plain.subarray(34)]);
    stream.writeUInt32LE(stream.readUInt32LE(24) + hidden.length, 24);
    return stream;
  };
  /** The same file with the last sector of its directory moved to its end. */
  const directoryLast = (file: Buffer): Buffer => {
    const offsetOf = (sector: number): number => (sector + 1) * 512;
    const fat = offsetOf(file.readUInt32LE(76));
    let [before, last] = [-1, file.readUInt32LE(48)];
    for (let next = file.readUInt32LE(fat + last * 4); next !== 0xfffffffe; next = file.readUInt32LE(fat + last * 4)) [before, last] = [last, next];
    const moved = Buffer.concat([file, file.subarray(offsetOf(last), offsetOf(last + 1))]);
    const sector = file.length / 512 - 1;
    moved.writeUInt32LE(sector, fat + before * 4);
    moved.writeUInt32LE(0xfffffffe, fat + sector * 4);
    return moved;
  };
  /** As some programs write it: the last sector ends where its content does, not at its 512 bytes. */
  const unpadded = compoundFileOf([['Workbook', workbookStreamOf([worksheet], { padTo: 5000 })]]).subarray(0, -(5120 - 5000));

  it.each<[string, Buffer, string]>([
    ['a workbook', xlsOf(), 'ventas.xls'],
    ['one with several sheets and a chart', xlsOf([worksheet, chart, worksheet]), 'Ventas 2026.XLS'],
    ['a small one, whose workbook is in the mini stream', xlsOf([worksheet], [], { padTo: 0 }), 'ventas.xls'],
    ['a large one, over many sectors', xlsOf([worksheet], [], { padTo: 3 * 1024 * 1024 }), 'ventas.xls'],
    ['one of Excel 5.0/95', compoundFileOf([book(worksheet, chart)]), 'ventas.xls'],
    ['one for Excel 97-2003 and 5.0/95 at once', xlsOf([worksheet], [book(worksheet)]), 'ventas.xls'],
    ['one that a program wrote as of 97-2003 under the older name', compoundFileOf([['Book', workbookStreamOf([worksheet])]]), 'ventas.xls'],
    ['one whose last sector is not filled', unpadded, 'ventas.xls'],
    ['one with another workbook embedded in it', xlsOf([worksheet], [embedded(['Workbook', workbookStreamOf([worksheet])])]), 'ventas.xls'],
    ['one with an .xlsx embedded in it', xlsOf([worksheet], [embedded(['Package', FILES.xlsx])]), 'ventas.xls'],
  ])('accepts %s once the installation adds it', (_, bytes, filename) => {
    expect(expectOk(typeOf(bytes, filename, withExcel))).toBe(AttachmentType.XLS);
  });

  it('is an extra type: refused (NOT_ALLOWED) until the installation adds it, with macros or without', () => {
    expect(DEFAULT_ATTACHMENT_TYPES).not.toContain(AttachmentType.XLS);
    expect(reasonOf(xlsOf(), 'ventas.xls')).toBe('NOT_ALLOWED');
    expect(reasonOf(xlsOf([worksheet], [VBA_PROJECT]), 'ventas.xls')).toBe('NOT_ALLOWED');
  });

  it('is served as a download: never inline and never played', () => {
    expect(MEDIA_TYPE_OF.xls).toBe('application/vnd.ms-excel');
    expect(INLINE_ATTACHMENT_TYPES).not.toContain(AttachmentType.XLS);
    expect(PLAYABLE_ATTACHMENT_TYPES).not.toContain(AttachmentType.XLS);
  });

  it.each<[string, Buffer]>([
    ['a VBA project', xlsOf([worksheet], [VBA_PROJECT])],
    ['a VBA project whose storage is written in lower case', xlsOf([worksheet], [['_vba_project_cur', []]])],
    ['an Excel 4.0 macro sheet, which leaves no VBA project', xlsOf([worksheet, macroSheet])],
    ['a macro sheet listed as a worksheet', xlsOf([{ listed: worksheet.listed, starts: macroSheet.starts }])],
    ['a VBA module among its sheets', xlsOf([worksheet, vbaModule])],
    ['a macro sheet of Excel 5.0/95', compoundFileOf([book(worksheet, macroSheet)])],
    ['a VBA module listed as a worksheet', compoundFileOf([book({ listed: worksheet.listed, starts: vbaModule.starts })])],
    ['a VBA module of Excel 5.0', compoundFileOf([book(worksheet, vbaModule)])],
    ['a VBA project of Excel 95', compoundFileOf([book(worksheet), ['_VBA_PROJECT', []]])],
    ['a macro sheet only in its Excel 5.0/95 half', xlsOf([worksheet], [book(macroSheet)])],
    ['a password, which hides whether it has them', xlsOf([worksheet], [], { password: true })],
    ['an embedded workbook with a VBA project', xlsOf([worksheet], [embedded(['Workbook', workbookStreamOf([worksheet])], VBA_PROJECT)])],
    ['an embedded workbook with a macro sheet', xlsOf([worksheet], [embedded(['Workbook', workbookStreamOf([macroSheet])])])],
    ['an embedded .xlsm', xlsOf([worksheet], [embedded(['Package', FILES.xlsm])])],
  ])('refuses one with %s, and says it is the macros (MACROS)', (_, bytes) => {
    expect(reasonOf(bytes, 'ventas.xls', withExcel)).toBe('MACROS');
  });

  it.each<[string, Buffer]>([
    ['one of a version nobody knows', compoundFileOf([['Book', workbookStreamOf([worksheet], { version: 4 })]])],
    ['one with two workbooks', xlsOf([worksheet], [['WORKBOOK', workbookStreamOf([worksheet])]])],
    ['one whose workbook is only a name', compoundOf(['\u0001CompObj', 'Workbook'])],
    ['one whose workbook is something else', compoundFileOf([['Workbook', Buffer.alloc(5000, 0x41)]])],
    ['one whose list of sheets never ends', compoundFileOf([['Workbook', workbookStreamOf([worksheet]).subarray(0, 30)]])],
    ['one with a sheet that is not where the list says', compoundFileOf([['Workbook', Buffer.concat([workbookStreamOf([]).subarray(0, 20), xlsRecord(0x0085, Buffer.from([0xff, 0xff, 0xff, 0x7f, 0, 0, 1, 0, 0x41])), xlsRecord(0x000a), Buffer.alloc(4096)])]])],
    ['one with a sheet of a kind nobody knows', xlsOf([{ listed: 9, starts: 0x10 }])],
    ['one cut short', xlsOf([worksheet], [], { padTo: 20_000 }).subarray(0, 8_000)],
    ['one without sheets', xlsOf([])],
    ['one with another start among its globals, which may hide the sheets after it', compoundFileOf([['Workbook', nestedGlobals()]])],
    ['one with an embedded file that is no Office file', withPackage(Buffer.from('not a zip'))],
    ['one with an embedded zip that is no Office file', withPackage(FILES.zip)],
    ['one with an embedded Office file cut short', withPackage(FILES.xlsm.subarray(0, -10))],
    ['one with an embedded Office file whose list of entries is elsewhere (ZIP64)', withPackage(zip64Of(FILES.xlsm))],
    ['one with an embedded Office file whose content types are too long to read', withPackage(zipOf([['[Content_Types].xml', `<Types>${' '.repeat(1024 * 1024)}macroEnabled</Types>`], ['xl/workbook.xml', '<doc/>'], ['xl/renamed.bin', 'macro']]))],
    ['one with an embedded Office file under a password', withPackage(compoundFileOf([['EncryptionInfo', Buffer.alloc(100)], ['EncryptedPackage', Buffer.alloc(5000)]]))],
    ['one with an embedded PowerPoint of before 2007, whose macros are inside its stream', xlsOf([worksheet], [embedded(['PowerPoint Document', Buffer.alloc(100)])])],
  ])('denies %s: it cannot be checked (DENIED)', (_, bytes) => {
    expect(reasonOf(bytes, 'ventas.xls', withExcel)).toBe('DENIED');
  });

  it('denies the other files of the same container, whatever they are called', () => {
    expect(reasonOf(compoundOf(['\u0001CompObj', 'WordDocument', '1Table']), 'ventas.xls', withExcel)).toBe('DENIED');
    expect(reasonOf(compoundOf(['\u0005SummaryInformation', '\u4840\u3b3f\u43f2']), 'ventas.xls', withExcel)).toBe('DENIED');
    expect(reasonOf(FILES.html, 'ventas.xls', withExcel)).toBe('DENIED');
  });

  it('refuses a workbook named as something else, and something else named as a workbook (MISMATCH)', () => {
    expect(reasonOf(xlsOf(), 'factura.pdf', withExcel)).toBe('MISMATCH');
    expect(reasonOf(xlsOf([worksheet], [VBA_PROJECT]), 'factura.pdf', withExcel)).toBe('MISMATCH');
    expect(reasonOf(FILES.xlsx, 'ventas.xls', withExcel)).toBe('MISMATCH');
    expect(reasonOf(FILES.csv, 'ventas.xls', withExcel)).toBe('MISMATCH');
    expect(reasonOf(xlsOf(), 'obra.mpp', [...withExcel, AttachmentType.MPP])).toBe('MISMATCH');
  });

  it('denies one whose sectors never end or are shared, without hanging', () => {
    const looped = Buffer.from(xlsOf([worksheet], [], { padTo: 20_000 }));
    const fat = (looped.readUInt32LE(76) + 1) * 512;
    const directory = (looped.readUInt32LE(48) + 1) * 512;
    const start = looped.readUInt32LE(directory + 2 * 128 + 116); // entry 2 is the workbook
    looped.writeUInt32LE(start, fat + start * 4); // its first sector is followed by itself
    expect(reasonOf(looped, 'ventas.xls', withExcel)).toBe('DENIED');

    const shared = Buffer.from(xlsOf([worksheet], [embedded(['Workbook', workbookStreamOf([worksheet])])]));
    const entries = (shared.readUInt32LE(48) + 1) * 512;
    shared.writeUInt32LE(shared.readUInt32LE(entries + 2 * 128 + 116), entries + 4 * 128 + 116); // the embedded workbook claims the sectors of the outer one
    expect(reasonOf(shared, 'ventas.xls', withExcel)).toBe('DENIED');
  });

  it('never loses the macros with the end of a directory that is cut short', () => {
    const file = directoryLast(xlsOf([worksheet], [['a', Buffer.from('a')], ['bb', Buffer.from('b')], VBA_PROJECT]));
    expect(reasonOf(file, 'ventas.xls', withExcel)).toBe('MACROS');
    expect(reasonOf(file.subarray(0, -1), 'ventas.xls', withExcel)).toBe('DENIED');
    expect(reasonOf(file.subarray(0, -100), 'ventas.xls', withExcel)).toBe('DENIED');
  });

  it('denies one that says its small streams are kept in another way than the format allows', () => {
    const file = Buffer.from(xlsOf());
    file.writeUInt32LE(0, 56);
    expect(reasonOf(file, 'ventas.xls', withExcel)).toBe('DENIED');
  });

  it('checks up to 50 embedded Office files, and denies one with more', () => {
    const embedding = (count: number): Buffer => xlsOf([worksheet], Array.from({ length: count }, (_, i) => [`MBD${String(i)}`, [['Package', FILES.xlsx]]] as const));
    expect(expectOk(typeOf(embedding(50), 'ventas.xls', withExcel))).toBe(AttachmentType.XLS);
    expect(reasonOf(embedding(51), 'ventas.xls', withExcel)).toBe('DENIED');
  });

  it('does not look for the macros where the installation does not take the type, and never says there are none', () => {
    const sniffed = sniffAttachment(xlsOf(), DEFAULT_ATTACHMENT_TYPES);
    expect(sniffed).toEqual({ kind: 'MACROS', type: AttachmentType.XLS });
    expect(expectErr(classifyAttachment(sniffed, 'ventas.xls', withExcel), AttachmentTypeNotAllowedError).reason).toBe('MACROS');
    expect(sniffAttachment(xlsOf(), withExcel)).toEqual({ kind: 'TYPE', type: AttachmentType.XLS });
  });

  it('names the reason in the problem only for the macros, so a client can say it', () => {
    expect(new AttachmentTypeNotAllowedError('MACROS').problemField).toEqual({ field: 'file', reason: 'MACROS' });
    expect(new AttachmentTypeNotAllowedError('DENIED').problemField).toBeUndefined();
  });
});
