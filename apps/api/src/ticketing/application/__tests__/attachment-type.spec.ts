import { describe, expect, it } from 'vitest';
import { compoundOf, FILES, projectEntries } from '../../../../test/support/files.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { AttachmentType, attachmentNameOfType, classifyAttachment, DEFAULT_ATTACHMENT_TYPES, EXTRA_ATTACHMENT_TYPES, INLINE_ATTACHMENT_TYPES, MEDIA_TYPE_OF, PLAYABLE_ATTACHMENT_TYPES, PREVIEWABLE_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { AttachmentTypeNotAllowedError } from '../../domain/ticketing.errors.js';
import { sniffAttachment } from '../sniff-attachment.js';

const typeOf = (bytes: Uint8Array, filename: string, allowed = DEFAULT_ATTACHMENT_TYPES) => classifyAttachment(sniffAttachment(bytes), filename, allowed);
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
    expect(EXTRA_ATTACHMENT_TYPES).toEqual([AttachmentType.ZIP, AttachmentType.MPP]);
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
    ['an Excel workbook of before 2007', compoundOf(['\u0001CompObj', 'Workbook'])],
    ['a compound file with the properties of a project and nothing else of it', compoundOf(['Props14'])],
    ['a project whose parts are of two versions', compoundOf(['\u0001CompObj', '   112', 'Props14'])],
    ['a compound file cut short', project.subarray(0, 600)],
    ['a compound file with only its signature', FILES.msi],
  ])('still denies %s named .mpp (DENIED)', (_, bytes) => {
    expect(reasonOf(bytes, 'obra.mpp', withProject)).toBe('DENIED');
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
