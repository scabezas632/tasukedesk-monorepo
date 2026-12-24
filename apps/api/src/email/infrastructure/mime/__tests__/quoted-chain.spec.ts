import { describe, expect, it } from 'vitest';
import { quotedChainOf } from '../quoted-chain.js';

const lines = (...text: string[]): string => text.join('\n');
/** The chain as a reader sees it: who, when and what, each cut from the text by the marks and without the `>` of its level. */
const read = (text: string) =>
  quotedChainOf(text).messages.map(({ start, length, textStart, depth, author, date }) => {
    const words = (mark: { start: number; length: number } | null): string | null => (mark === null ? null : text.slice(mark.start, mark.start + mark.length).replace(/\s*\n[>\s]*/g, ' '));
    const body = text.slice(textStart, start + length).split('\n').map((line) => line.replace(new RegExp(`^(?: ?> ?){0,${String(depth)}}`), '')).join('\n').trim();
    return { author: words(author), date: words(date), text: body };
  });
const startOf = (text: string): number | undefined => quotedChainOf(text).messages[0]?.start;

describe('quotedChainOf (ADR-0167 §1)', () => {
  it('reads the reply of Gmail, whose line may wrap, and the messages quoted inside it', () => {
    const text = lines(
      'Sigue fallando.', '',
      'El lun, 12 oct 2026 a las 10:00, Soporte Acme (<soporte@help.example>)', 'escribió:', '',
      '> Hola Jane, prueba de nuevo.', '>',
      '> On Sun, Oct 11, 2026 at 9:30 PM Jane Doe <jane@acme.example> wrote:', '>',
      '>> No puedo entrar.', '>> Gracias',
    );
    expect(read(text)).toEqual([
      { author: 'Soporte Acme', date: 'lun, 12 oct 2026 a las 10:00', text: 'Hola Jane, prueba de nuevo.' },
      { author: 'Jane Doe', date: 'Sun, Oct 11, 2026 at 9:30 PM', text: 'No puedo entrar.\nGracias' },
    ]);
    expect(startOf(text)).toBe(text.indexOf('El lun'));
  });

  it('reads the history Outlook writes under a rule, one block of headers per message', () => {
    const text = lines(
      'Buenas tardes, ¿alguna novedad?', '',
      '________________________________',
      'De: Pedro Soto <pedro@acme.example>', 'Enviado: martes, 13 de octubre de 2026 9:15', 'Para: Juan Perez <juan@acme.example>; Ana Soto', '<ana@acme.example>', 'CC: Soporte', 'Asunto: RE: Reporte', '',
      'Lo reviso hoy.', '',
      '________________________________',
      'From: Juan Perez <juan@acme.example>', 'Sent: Monday, October 12, 2026 10:00 AM', 'To: Pedro Soto <pedro@acme.example>', 'Subject: Reporte', '',
      'El reporte no carga.',
    );
    expect(read(text)).toEqual([
      { author: 'Pedro Soto', date: 'martes, 13 de octubre de 2026 9:15', text: 'Lo reviso hoy.' },
      { author: 'Juan Perez', date: 'Monday, October 12, 2026 10:00 AM', text: 'El reporte no carga.' },
    ]);
    expect(startOf(text)).toBe(text.indexOf('____'));
  });

  it.each<[string, string, { author: string | null; date: string | null; text: string }]>([
    ['the forward of Gmail', lines('Para su gestión.', '', '---------- Forwarded message ---------', 'De: Jane Doe <jane@acme.example>', 'Date: lun, 12 oct 2026 a las 10:00', 'Subject: Factura', 'To: <pedro@acme.example>', '', '', 'Adjunto la factura.'), { author: 'Jane Doe', date: 'lun, 12 oct 2026 a las 10:00', text: 'Adjunto la factura.' }],
    ['the forward of Apple Mail', lines('Ver abajo', '', 'Begin forwarded message:', '', '> From: Jane Doe <jane@acme.example>', '> Subject: Invoice', '> Date: 12 October 2026 at 10:00:00 GMT-3', '> To: pedro@acme.example', '> ', '> Here it is.'), { author: 'Jane Doe', date: '12 October 2026 at 10:00:00 GMT-3', text: 'Here it is.' }],
    ['the reply of Apple Mail, quoted with its own line', lines('Listo', '', '> On 12 Oct 2026, at 10:00, Soporte <soporte@help.example> wrote:', '> ', '> Hola Ana, prueba de nuevo.'), { author: 'Soporte', date: '12 Oct 2026, at 10:00', text: 'Hola Ana, prueba de nuevo.' }],
    ['the original message of an old Outlook', lines('Ok', '', '-----Mensaje original-----', 'De: Jane Doe [mailto:jane@acme.example]', 'Enviado el: lunes, 12 de octubre de 2026 10:00', 'Para: Pedro', 'Asunto: Factura', '', 'Va la factura.'), { author: 'Jane Doe', date: 'lunes, 12 de octubre de 2026 10:00', text: 'Va la factura.' }],
    ['headers in bold, and an author with only an address', lines('Ok', '', '*De:* jane@acme.example', '*Enviado:* lunes, 12 de octubre de 2026 10:00', '*Para:* Pedro', '*Asunto:* Factura', '', 'Va la factura.'), { author: 'jane@acme.example', date: 'lunes, 12 de octubre de 2026 10:00', text: 'Va la factura.' }],
    ['headers in one paragraph each, as an HTML may convert', lines('Ok', '', 'From: Jane Doe', '', 'Sent: Monday, October 12, 2026 10:00 AM', '', 'To: Pedro', '', 'Subject: Invoice', '', 'Here it is.'), { author: 'Jane Doe', date: 'Monday, October 12, 2026 10:00 AM', text: 'Here it is.' }],
    ['a reply that does not mark its quote', lines('Ok', '', 'On Monday, October 12, 2026 at 10:00:00 AM GMT-3, Jane Doe <jane@acme.example> wrote:', '', 'Here it is.'), { author: 'Jane Doe', date: 'Monday, October 12, 2026 at 10:00:00 AM GMT-3', text: 'Here it is.' }],
  ])('reads %s', (_, text, message) => {
    expect(read(text)).toEqual([message]);
  });

  it('covers the text from the first message to the end, with nothing left between two of them', () => {
    const text = lines('Hola', '', 'De: A <a@x.example>', 'Fecha: 1/10/2026 10:00', 'Asunto: x', '', 'uno', '', '-----Original Message-----', 'From: B <b@x.example>', 'Sent: 1/9/2026', 'Subject: x', '', 'dos');
    const { messages } = quotedChainOf(text);
    expect(messages.map((message) => message.start + message.length)).toEqual([messages[1]?.start, text.length]);
    expect(text.slice(messages[1]?.start)).toMatch(/^-----Original Message-----/);
  });

  it.each<[string, string]>([
    ['a plain message', 'Hola, el login no funciona.\nGracias'],
    ['an answer written under the quote', lines('El lun, 12 oct 2026 a las 10:00, Soporte <s@help.example> escribió:', '> ¿Qué error sale?', '', 'Sale un 500.')],
    ['answers written between the lines of the quote', lines('Va:', 'On Mon, Oct 12, 2026 at 10:00 AM Support <s@help.example> wrote:', '> Which browser?', 'Firefox', '> Which version?', '140')],
    ['a quote that names nobody', lines('Sí.', '', '> ¿Lo probaste?')],
    ['a sentence that ends like the line of a reply', lines('On Monday 12 the client wrote:', 'please call me back')],
    ['a request that lists from, to and a date', lines('Cotizar envío:', 'De: Santiago', 'Para: Concepción', 'Fecha: 12-10-2026', 'Gracias')],
    ['a form with a date and a subject that name no message', lines('Pedido nuevo', '', 'De: Bodega central', 'Fecha: 12-10-2026', 'Asunto: Reposición', 'Faltan 20 cajas.')],
    ['a line with «De:» alone', lines('De: Santiago', 'Para: Concepción', '¿Cuánto cuesta el envío?')],
  ])('answers nothing for %s: the message stays as it was (§5)', (_, text) => {
    expect(quotedChainOf(text).messages).toEqual([]);
  });

  it('leaves an inner message unsplit when its own quote is not the end of it', () => {
    const text = lines('Ok', '', 'On Mon, Oct 12, 2026 at 10:00 AM A <a@x.example> wrote:', '> one', '> On Sun, Oct 11, 2026 at 10:00 AM B <b@x.example> wrote:', '>> two', '> signed, A');
    expect(read(text)).toHaveLength(1);
    expect(read(text)[0]?.text).toBe('one\nOn Sun, Oct 11, 2026 at 10:00 AM B <b@x.example> wrote:\n> two\nsigned, A');
  });

  it.each<[string, string, boolean]>([
    ['the forward of Gmail', lines('Ver', '', '---------- Forwarded message ---------', 'From: A <a@x.example>', 'Date: 1/10/2026', 'Subject: x', '', 'uno'), true],
    ['a history with nothing written before it', lines('', 'De: A <a@x.example>', 'Enviado: 1/10/2026', 'Asunto: x', '', 'uno'), true],
    ['a reply', lines('Ok', '', 'De: A <a@x.example>', 'Enviado: 1/10/2026', 'Asunto: x', '', 'uno'), false],
  ])('says whether it is forwarded: %s', (_, text, forwarded) => {
    expect(quotedChainOf(text).forwarded).toBe(forwarded);
  });

  it('takes a sender without an address when the date says the time, as Outlook writes a colleague', () => {
    expect(read(lines('Ok', '', 'De: Pedro Soto', 'Enviado: martes, 13 de octubre de 2026 9:15', 'Para: Juan Perez', 'Asunto: Reporte', '', 'Lo reviso.'))).toMatchObject([{ author: 'Pedro Soto', text: 'Lo reviso.' }]);
  });

  it.each<[string, string]>([
    ['a sender with a run of blanks', `hola\n\nDe: a${' '.repeat(200_000)}b\nEnviado: 1/10/2026 10:00\nAsunto: y\n\nz`],
    ['recipients that never end, over a quote that is not the end', `${'De: x@a.example,\nEnviado: 1/10/2026,@\nAsunto: @,\n'.repeat(40_000)}`.replaceAll(/^/gm, '> ') + '\nfin'],
    ['a date with a run of digits', `De: a\nEnviado: ${'1 '.repeat(200_000)}\nAsunto: y\n\nz`],
  ])('reads %s without going back over it', (_, text) => {
    const started = performance.now();
    quotedChainOf(text);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('stays linear on a body of megabytes, and splits at most 50 messages', () => {
    const block = lines('De: A <a@x.example>', 'Enviado: 1/10/2026', 'Asunto: x', '', 'uno', '');
    const text = `${'> El a\nOn b\n'.repeat(100_000)}\n${block.repeat(5000)}`;
    const started = performance.now();
    const { messages } = quotedChainOf(text);
    expect(messages).toHaveLength(50);
    expect((messages.at(-1)?.start ?? 0) + (messages.at(-1)?.length ?? 0)).toBe(text.length);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
