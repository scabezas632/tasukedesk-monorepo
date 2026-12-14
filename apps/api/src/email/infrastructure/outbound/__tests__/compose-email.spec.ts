import { describe, expect, it } from 'vitest';
import PostalMime from 'postal-mime';
import { imageLabelOf } from '../../../../shared/kernel/reply-settings.js';
import { composeEmail, replyHtmlOf, replyTextOf } from '../compose-email.js';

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

  describe('with an HTML part (ADR-0087 §7)', () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const html = '<!DOCTYPE html><html><body><p>Hola <strong>Jane</strong> ¿qué tal?</p><img src="cid:logo.1@acme.example.com" alt="logo"></body></html>';
    /** The `Content-Type` of every part, in the order they are written: the tree of the message read depth first. */
    const tree = (raw: Uint8Array): string[] => [...new TextDecoder().decode(raw).matchAll(/^Content-Type: ([^;\r\n]+)/gm)].map((match) => match[1] ?? '');

    it('writes multipart/alternative: the text first, then the HTML, both 7-bit clean', async () => {
      const raw = composeEmail({ ...base, html: { body: '<p>Hola ¿qué tal?</p>', related: [] } });
      expect(tree(raw)).toEqual(['multipart/alternative', 'text/plain', 'text/html']);
      expect([...raw].every((byte) => byte < 128)).toBe(true);
      const parsed = await PostalMime.parse(raw);
      expect(parsed.text?.trim()).toBe('Hola Jane,\nya salió. ¡Gracias!');
      expect(parsed.html).toBe('<p>Hola ¿qué tal?</p>');
      expect(parsed.attachments).toEqual([]);
    });

    it('puts the HTML and its inline images in a multipart/related, each image a cid: part shown inline, and the files around them in multipart/mixed', async () => {
      const raw = composeEmail({
        ...base,
        attachments: [{ filename: 'Cotización.pdf', contentType: 'application/pdf', content: new TextEncoder().encode('%PDF') }],
        html: { body: html, related: [{ contentId: 'logo.1@acme.example.com', filename: 'logo ñ.png', contentType: 'image/png', content: PNG }] },
      });
      expect(tree(raw)).toEqual(['multipart/mixed', 'multipart/alternative', 'text/plain', 'multipart/related', 'text/html', 'image/png', 'application/pdf']);
      const text = new TextDecoder().decode(raw);
      expect(text).toMatch(/^Content-Type: multipart\/related; type="text\/html"; boundary="tasuke-[0-9a-f]{24}"\r$/m);
      expect(text).toMatch(/^Content-ID: <logo\.1@acme\.example\.com>\r$/m);
      expect([...raw].every((byte) => byte < 128)).toBe(true);
      const parsed = await PostalMime.parse(raw);
      expect(parsed.html).toBe(html);
      expect(parsed.text?.trim()).toBe('Hola Jane,\nya salió. ¡Gracias!');
      expect(parsed.attachments.map((file) => ({ filename: file.filename, mimeType: file.mimeType, disposition: file.disposition, contentId: file.contentId, related: file.related === true }))).toEqual([
        { filename: 'logo ñ.png', mimeType: 'image/png', disposition: 'inline', contentId: '<logo.1@acme.example.com>', related: true },
        { filename: 'Cotización.pdf', mimeType: 'application/pdf', disposition: 'attachment', contentId: undefined, related: false },
      ]);
      expect(new Uint8Array(parsed.attachments[0]?.content as ArrayBuffer)).toEqual(PNG);
    });

    it('refuses a Content-ID with a line break: it is ours, a bug if broken', () => {
      expect(() => composeEmail({ ...base, html: { body: html, related: [{ contentId: 'x\r\nBcc: a@b.c', filename: 'logo.png', contentType: 'image/png', content: PNG }] } })).toThrow();
    });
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

describe('the HTML of a reply (ADR-0087 §7)', () => {
  const at = new Date('2026-10-12T10:00:00.000Z');
  /** Where each piece starts in the document, -1 when it is not there. */
  const positions = (html: string, pieces: readonly string[]): number[] => pieces.map((piece) => html.indexOf(piece));

  it('is one document with the body, the signature after its separator, the number line and the quote of the customer, in that order', () => {
    const html = replyHtmlOf({ body: '<p>Ya <strong>salió</strong>.</p>', signature: '<p>Ana</p>', ticketNumber: 'IBU-1042', language: 'es', quote: { body: 'Sigue sin llegar\nnada', at } });
    expect(html).toMatch(/^<!DOCTYPE html><html><head><meta charset="UTF-8"><\/head><body[^>]*>/);
    expect(html).toMatch(/<\/body><\/html>$/);
    const order = positions(html, ['<p>Ya <strong>salió</strong>.</p>', '--&nbsp;', '<p>Ana</p>', 'Ticket IBU-1042 · Para seguir la conversación, responde a este correo.', 'Mensaje del 12 oct 2026, 10:00 UTC:', 'Sigue sin llegar<br>nada']);
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toMatch(/<blockquote[^>]*>Sigue sin llegar<br>nada<\/blockquote>/);
    expect(html).not.toMatch(/<script|src="http|<link/i);
  });

  it('escapes the customer\'s quoted text: it never becomes markup', () => {
    const html = replyHtmlOf({ body: '<p>Hola</p>', signature: null, ticketNumber: 'IBU-1042', language: 'es', quote: { body: '<script>alert("x")</script> & <img src=x>', at } });
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });

  it('says it in English, and leaves out the signature and the quote with their separator and header when there are none', () => {
    const html = replyHtmlOf({ body: '<p>Done.</p>', signature: null, ticketNumber: 'IBU-7', language: 'en', quote: { body: ' \n ', at } });
    expect(html).toContain('Ticket IBU-7 · To continue the conversation, reply to this email.');
    expect(html).not.toContain('--&nbsp;');
    expect(html).not.toContain('Message of');
    expect(html).not.toContain('<blockquote');
  });
});

describe('the label of an image the plain text cannot show (ADR-0087 §7)', () => {
  it('is in the customer\'s language', () => {
    expect(imageLabelOf('es')('logo')).toBe('[imagen: logo]');
    expect(imageLabelOf('en')('logo')).toBe('[image: logo]');
  });
});

// ADR-0145 §8: the link to complete the missing fields goes under what the agent wrote, in a block of ours.
describe('the link to complete the missing fields under a reply (ADR-0145 §8)', () => {
  const fieldsLink = 'https://api.example.com/v1/public/field-requests/a.b.c';
  const base = { signature: 'Ana · Producto X', ticketNumber: 'IBU-1042', quote: null, fieldsLink };

  it('goes after the text and before the signature, in the language of the customer', () => {
    expect(replyTextOf({ ...base, body: 'Hola\n', language: 'es' })).toBe(
      ['Hola', '', 'Completa aquí los datos que faltan:', fieldsLink, '', '-- ', 'Ana · Producto X', '', 'Ticket IBU-1042 · Para seguir la conversación, responde a este correo.'].join('\n'),
    );
    expect(replyTextOf({ ...base, body: 'Hi', language: 'en' })).toContain(`Hi\n\nComplete the missing details here:\n${fieldsLink}\n\n-- \n`);
  });

  it('is a link in the HTML, in the same place, with its address escaped', () => {
    const html = replyHtmlOf({ ...base, body: '<p>Hola</p>', signature: '<p>Ana</p>', language: 'es', fieldsLink: `${fieldsLink}?a="b"&c` });
    expect(html).toContain(`href="${fieldsLink}?a=&quot;b&quot;&amp;c"`);
    expect(html).toMatch(/<p>Hola<\/p><p[^>]*><a [^>]*>Completar los datos que faltan<\/a><\/p><p[^>]*>--&nbsp;<\/p><p>Ana<\/p>/);
    expect(replyHtmlOf({ ...base, body: '<p>Hi</p>', language: 'en' })).toContain('>Complete the missing details</a>');
  });
});

// ADR-0141 §5: the conversation under the reply, in the customer's language, from the pieces the channel already rendered.
describe('the conversation under a reply (ADR-0141 §5)', () => {
  const at = new Date('2026-10-12T10:00:00.000Z');
  const history = [
    { author: 'Ana Pérez · Producto X', at, text: 'Ya salió.', html: '<p>Ya <strong>salió</strong>.</p>', files: ['guía.pdf', 'foto.png'] },
    { author: '', at, text: 'Sigue sin llegar', html: 'Sigue sin llegar', files: [] },
  ];
  const base = { body: 'Hola', signature: null, ticketNumber: 'IBU-1042', quote: null };

  it('writes a heading and one block per message in the text: who and when, its body, and the names of its files', () => {
    const text = replyTextOf({ ...base, language: 'es', history });
    expect(text).toBe(
      ['Hola', '', 'Ticket IBU-1042 · Para seguir la conversación, responde a este correo.', '', 'Conversación anterior', '', 'Ana Pérez · Producto X · 12 oct 2026, 10:00 UTC', 'Ya salió.', 'Archivos: guía.pdf, foto.png', '', 'Cliente · 12 oct 2026, 10:00 UTC', 'Sigue sin llegar'].join('\n'),
    );
  });

  it('writes it in English for an English product', () => {
    const text = replyTextOf({ ...base, language: 'en', history: [history[0]!, history[1]!] });
    expect(text).toContain('Previous conversation');
    expect(text).toContain('Files: guía.pdf, foto.png');
    expect(text).toContain('Customer · ');
  });

  it('writes the same blocks in the HTML, with the rendered body as it is and everything else escaped', () => {
    const html = replyHtmlOf({ ...base, language: 'es', history: [{ author: '<b>Eve</b> & co', at, text: 'x', html: '<p>Hola</p>', files: ['<a>.pdf'] }] });
    expect(html).toContain('Conversación anterior');
    expect(html).toContain('&lt;b&gt;Eve&lt;/b&gt; &amp; co');
    expect(html).toContain('<p>Hola</p>');
    expect(html).toContain('Archivos: &lt;a&gt;.pdf');
    expect(html).not.toContain('<b>Eve</b>');
  });

  it('writes nothing under the reply for an empty history, and the e-mail is exactly as before without one', () => {
    const plain = replyTextOf({ ...base, language: 'es', quote: null });
    expect(replyTextOf({ ...base, language: 'es', history: [] })).toBe(plain);
    expect(replyHtmlOf({ ...base, body: '<p>Hola</p>', language: 'es', history: [] })).toBe(replyHtmlOf({ ...base, body: '<p>Hola</p>', language: 'es' }));
  });
});
