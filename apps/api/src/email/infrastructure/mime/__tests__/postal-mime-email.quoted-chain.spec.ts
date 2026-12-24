import { describe, expect, it } from 'vitest';
import type { ParsedEmail } from '../../../application/ports/inbound-email-parser.js';
import { PostalMimeEmailParser } from '../postal-mime-email.parser.js';
import { alternativeMail, appleMail, gmailMail, outlookMail, plainMail } from './fixtures/synthetic-mail.js';

const parser = new PostalMimeEmailParser();
const cut = (text: string, mark: { start: number; length: number } | null): string | null => (mark === null ? null : text.slice(mark.start, mark.start + mark.length));
const chainOf = ({ text, quotedMessages }: ParsedEmail): Array<[string | null, string | null, string]> =>
  quotedMessages.map((message) => [cut(text, message.author), cut(text, message.date), text.slice(message.textStart, message.start + message.length).replace(/^[ >]+/gm, '').trim()]);

const OUTLOOK_HISTORY = ['________________________________', 'De: Pedro Soto <pedro@acme.example>', 'Enviado: martes, 13 de octubre de 2026 9:15', 'Para: Juan Perez <juan@acme.example>', 'Asunto: RE: Reporte', '', 'Lo reviso hoy.'];
const OUTLOOK_HTML =
  '<div>Buenas tardes</div><hr><div id="divRplyFwdMsg"><b>De:</b> Pedro Soto &lt;pedro@acme.example&gt;<br><b>Enviado:</b> martes, 13 de octubre de 2026 9:15<br><b>Para:</b> Juan<br><b>Asunto:</b> RE: Reporte</div><div>Lo reviso hoy.</div>';

describe('PostalMimeEmailParser: the messages an e-mail quotes (ADR-0167)', () => {
  it.each<[string, () => Uint8Array, [string, string, string]]>([
    ['Gmail', gmailMail, ['Soporte', 'lun, 12 oct 2026 a las 10:00', 'Hola Jane,\nprueba de nuevo.']],
    ['Outlook, HTML only', outlookMail, ['Soporte', 'Monday, October 12, 2026 10:00 AM', 'Hola Juan, prueba de nuevo.']],
    ['Apple Mail', appleMail, ['Soporte', '12 Oct 2026, at 10:00', 'Hola Ana, prueba de nuevo.']],
  ])('marks them in the text of %s, which keeps every word', async (_, mail, message) => {
    const parsed = await parser.parse(mail());
    expect(chainOf(parsed)).toEqual([message]);
    expect(parsed.quoteStart).toBe(parsed.quotedMessages[0]?.start);
  });

  it('never takes the history Outlook writes under a rule for the signature (S8), and folds the real one before it', async () => {
    const parsed = await parser.parse(plainMail(['Buenas tardes', '', 'Saludos,', 'Juan Perez', '+56 9 8765 4321', '', ...OUTLOOK_HISTORY]));
    expect(chainOf(parsed)).toEqual([['Pedro Soto', 'martes, 13 de octubre de 2026 9:15', 'Lo reviso hoy.']]);
    expect(parsed.quoteStart).toBe(parsed.text.indexOf('____'));
    expect(parsed.text.slice(parsed.signatureStart ?? 0, parsed.quoteStart ?? 0).trim()).toBe('Juan Perez\n+56 9 8765 4321');
    expect((await parser.parse(plainMail(['Buenas tardes', '', ...OUTLOOK_HISTORY]))).signatureStart).toBeNull();
  });

  it('leaves what a forward brings out of the quoted history: it is what the e-mail says', async () => {
    const parsed = await parser.parse(plainMail(['Para su gestión.', '', 'Saludos,', 'Pedro Soto', '+56 9 8765 4321', '', '---------- Forwarded message ---------', 'De: Jane Doe <jane@acme.example>', 'Date: lun, 12 oct 2026 a las 10:00', 'Subject: Factura', 'To: Pedro', '', 'Adjunto la factura.']));
    expect(chainOf(parsed)).toEqual([['Jane Doe', 'lun, 12 oct 2026 a las 10:00', 'Adjunto la factura.']]);
    expect(parsed.quoteStart).toBeNull();
    expect(parsed.forwardsQuoted).toBe(true);
    expect(parsed.signatureStart).toBe(parsed.text.indexOf('Pedro Soto'));
  });

  it.each<[string, string, boolean]>([
    ['RV: Reporte', 'a forward of Outlook', true],
    ['FW: Reporte', 'a forward in English', true],
    ['[EXTERNO] Fwd: Reporte', 'a forward a mail server labelled', true],
    ['RE: RV: Reporte', 'a reply to a forward', false],
    ['Reporte', 'a subject that says nothing', false],
  ])('reads in the subject «%s» %s, which a comment above the history does not tell', async (subject, _, forwarded) => {
    const parsed = await parser.parse(plainMail(['Para su gestión.', '', ...OUTLOOK_HISTORY], subject));
    expect(parsed.forwardsQuoted).toBe(forwarded);
    expect(chainOf(parsed)).toHaveLength(1);
    expect(parsed.quoteStart === parsed.text.indexOf('____')).toBe(!forwarded);
  });

  it('takes the body from the HTML when only it tells the messages apart (S9)', async () => {
    const parsed = await parser.parse(alternativeMail(['Buenas tardes'], OUTLOOK_HTML));
    expect(parsed.text.startsWith('Buenas tardes')).toBe(true);
    expect(chainOf(parsed)).toEqual([['Pedro Soto', 'martes, 13 de octubre de 2026 9:15', 'Lo reviso hoy.']]);
  });

  it('keeps the text part when it tells them apart, and when neither does (S7)', async () => {
    const both = await parser.parse(alternativeMail(['Buenas tardes', '', ...OUTLOOK_HISTORY], OUTLOOK_HTML));
    expect(both.text).toBe(['Buenas tardes', '', ...OUTLOOK_HISTORY].join('\n'));
    const none = await parser.parse(alternativeMail(['Hola', '', '> una cita'], '<div>Hola</div><blockquote>una cita</blockquote>'));
    expect(none).toMatchObject({ text: 'Hola\n\n> una cita', quotedMessages: [] });
  });
});
