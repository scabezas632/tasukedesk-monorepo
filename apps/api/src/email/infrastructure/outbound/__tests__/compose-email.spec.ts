import { describe, expect, it } from 'vitest';
import PostalMime from 'postal-mime';
import { composeEmail, replyTextOf } from '../compose-email.js';

const base = {
  from: { name: 'Ana Pérez · Producto X', address: 'soporte@acme.example.com' },
  to: { name: 'Jane "JD" Doe', address: 'jane@example.org' },
  cc: ['bo@example.org'],
  replyTo: 'soporte+IBU-1042@acme.example.com',
  subject: 'Re: Pedido número 17 — ¿dónde está?',
  messageId: 'IBU-1042.0199aa@acme.example.com',
  inReplyTo: 'second@example.org',
  references: ['first@example.org', 'second@example.org'],
  date: new Date('2026-10-12T12:00:00.000Z'),
  text: 'Hola Jane,\nya salió. ¡Gracias!',
  attachments: [] as Array<{ filename: string; contentType: string; content: Uint8Array }>,
};

describe('composeEmail (ADR-0048 §8: the e-mail of a reply)', () => {
  it('writes the headers of the reply, encoded where they are not ASCII, and a body any client reads back as it was', async () => {
    const raw = composeEmail(base);
    const text = new TextDecoder().decode(raw);
    expect(text).toMatch(/^Message-ID: <IBU-1042\.0199aa@acme\.example\.com>\r\n/m);
    expect(text).toMatch(/^In-Reply-To: <second@example\.org>\r\n/m);
    expect(text).toMatch(/^MIME-Version: 1\.0\r\n/m);
    expect([...raw].every((byte) => byte < 128)).toBe(true); // 7-bit clean: nothing a relay could mangle
    const parsed = await PostalMime.parse(raw);
    expect(parsed).toMatchObject({
      from: { name: 'Ana Pérez · Producto X', address: 'soporte@acme.example.com' },
      to: [{ name: 'Jane "JD" Doe', address: 'jane@example.org' }],
      cc: [{ address: 'bo@example.org' }],
      replyTo: [{ address: 'soporte+IBU-1042@acme.example.com' }],
      subject: 'Re: Pedido número 17 — ¿dónde está?',
      messageId: '<IBU-1042.0199aa@acme.example.com>',
      inReplyTo: '<second@example.org>',
      references: '<first@example.org> <second@example.org>',
    });
    expect(parsed.text?.trim()).toBe('Hola Jane,\nya salió. ¡Gracias!');
  });

  it('attaches the files with their names, any name', async () => {
    const raw = composeEmail({ ...base, cc: [], inReplyTo: null, references: [], attachments: [{ filename: 'Cotización final.pdf', contentType: 'application/pdf', content: new TextEncoder().encode('%PDF-1.7 hola') }] });
    const parsed = await PostalMime.parse(raw);
    expect(parsed.attachments.map((file) => [file.filename, file.mimeType, new TextDecoder().decode(file.content as ArrayBuffer)])).toEqual([['Cotización final.pdf', 'application/pdf', '%PDF-1.7 hola']]);
    expect(parsed.text?.trim()).toBe('Hola Jane,\nya salió. ¡Gracias!');
    expect(new TextDecoder().decode(raw)).not.toMatch(/^In-Reply-To:/m);
  });

  it('sends a subject, a name and a file name with line breaks or control characters on one line: the reply goes out and nothing is injected', async () => {
    const raw = composeEmail({
      ...base,
      subject: 'Hi\r\nBcc: evil@example.net',
      to: { name: 'Jane\nX-Evil: 1', address: 'jane@example.org' },
      attachments: [{ filename: 'a\r\nContent-Type: text/html.pdf', contentType: 'application/pdf', content: new TextEncoder().encode('%PDF') }],
    });
    const text = new TextDecoder().decode(raw);
    expect(text).not.toMatch(/^Bcc:/im);
    expect(text).not.toMatch(/^X-Evil:/im);
    const parsed = await PostalMime.parse(raw);
    expect(parsed.subject).toBe('Hi Bcc: evil@example.net');
    expect(parsed.to).toEqual([{ address: 'jane@example.org', name: 'Jane X-Evil: 1' }]);
    expect(parsed.attachments.map((file) => file.filename)).toEqual(['a Content-Type: text/html.pdf']);
  });

  it('still refuses an address or a Message-ID with a line break: those are ours, a bug if broken', () => {
    expect(() => composeEmail({ ...base, replyTo: 'a@b.c\r\nBcc: evil@example.net' })).toThrow();
    expect(() => composeEmail({ ...base, messageId: 'x\n@y' })).toThrow();
  });
});

describe('the text of a reply (ADR-0048 §8)', () => {
  it('is the agent\'s body, the signature, a line with the number in the customer\'s language and the quote of the last customer message', () => {
    expect(replyTextOf({ body: 'Ya salió.', signature: 'Ana\nProducto X', ticketNumber: 'IBU-1042', language: 'es', quote: { body: 'Sigue sin llegar\nnada', at: new Date('2026-10-12T10:00:00.000Z') } })).toBe(
      ['Ya salió.', '', '-- ', 'Ana', 'Producto X', '', 'Ticket IBU-1042 · Para seguir la conversación, responde a este correo.', '', 'Mensaje del 12 oct 2026, 10:00 UTC:', '> Sigue sin llegar', '> nada'].join('\n'),
    );
  });

  it('says it in English for a product whose customers read English, and without a signature or a quote', () => {
    expect(replyTextOf({ body: 'Done.', signature: null, ticketNumber: 'IBU-7', language: 'en', quote: null })).toBe(['Done.', '', 'Ticket IBU-7 · To continue the conversation, reply to this email.'].join('\n'));
  });

  it('ends at the number line, with the signature and no quote header, when there is no quote or only blank text to quote (ADR-0073 §3)', () => {
    const expected = ['Ya salió.', '', '-- ', 'Ana', '', 'Ticket IBU-1042 · Para seguir la conversación, responde a este correo.'].join('\n');
    expect(replyTextOf({ body: 'Ya salió.', signature: 'Ana', ticketNumber: 'IBU-1042', language: 'es', quote: null })).toBe(expected);
    expect(replyTextOf({ body: 'Ya salió.', signature: 'Ana', ticketNumber: 'IBU-1042', language: 'es', quote: { body: ' \n ', at: new Date('2026-10-12T10:00:00.000Z') } })).toBe(expected);
  });
});
