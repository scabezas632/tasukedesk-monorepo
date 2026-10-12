import { describe, expect, it } from 'vitest';
import { FILES } from '../../../../test/support/files.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { AttachmentType, classifyAttachment, DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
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
    ['an AVIF image (not on the list)', FILES.avif, 'photo.avif'],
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
