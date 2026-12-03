import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type EmailHtmlText, htmlToText } from '../../../../shared/infrastructure/text/html-to-text.js';
import { PostalMimeEmailParser } from '../postal-mime-email.parser.js';
import { alternativeMail } from './fixtures/synthetic-mail.js';

// The conversion of the tables (ADR-0137 §3) as each test needs it: failing on some HTML, or finding a table it then cannot place.
const conversion = vi.hoisted(() => ({ convert: undefined as ((html: string, placeImage?: unknown) => EmailHtmlText) | undefined }));
vi.mock('../../../../shared/infrastructure/text/html-to-text.js', async (original) => {
  const actual = await original<typeof import('../../../../shared/infrastructure/text/html-to-text.js')>();
  return { ...actual, htmlToEmailText: (html: string, placeImage?: never) => (conversion.convert ?? actual.htmlToEmailText)(html, placeImage) };
});

const parser = new PostalMimeEmailParser();
const TABLE = '<table><tr><th>Código</th><th>Nombre</th></tr><tr><td>1001</td><td>Ana Pérez</td></tr></table>';
const PLAIN = ['Hola, estos son los datos:', '', 'Código', 'Nombre', '1001', 'Ana Pérez'];
const HTML_ONLY = (html: string): Uint8Array => new TextEncoder().encode(['From: a@example.org', 'Content-Type: text/html; charset=utf-8', '', html].join('\r\n'));

describe('PostalMimeEmailParser: a mail is never lost to its tables (ADR-0137 §1)', () => {
  beforeEach(() => {
    conversion.convert = undefined;
  });

  it('keeps the body it had before when the conversion of the tables fails: the text/plain part, or the HTML as it was converted', async () => {
    conversion.convert = () => {
      throw new Error('html-to-text failed on this HTML');
    };
    const alternative = await parser.parse(alternativeMail(PLAIN, `<div>Hola, estos son los datos:</div>${TABLE}`));
    expect(alternative.text).toBe(PLAIN.join('\n'));
    expect(alternative.tables).toEqual([]);
    const htmlOnly = await parser.parse(HTML_ONLY(`<div>Hola</div>${TABLE}`));
    expect(htmlOnly.text).toBe(htmlToText(`<div>Hola</div>${TABLE}`));
    expect(htmlOnly.tables).toEqual([]);
  });

  it('keeps the text/plain part when a table is found but cannot be placed in the text with the images', async () => {
    conversion.convert = (html, placeImage) => (placeImage === undefined ? { text: 'a   b', tables: [{ start: 0, length: 5 }] } : { text: html, tables: [] });
    const parsed = await parser.parse(alternativeMail(PLAIN, `<div>Hola, estos son los datos:</div>${TABLE}`));
    expect(parsed.text).toBe(PLAIN.join('\n'));
    expect(parsed.tables).toEqual([]);
  });
});
