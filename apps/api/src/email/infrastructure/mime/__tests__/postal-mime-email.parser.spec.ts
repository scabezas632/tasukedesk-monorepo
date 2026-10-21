import { describe, expect, it } from 'vitest';
import { PostalMimeEmailParser } from '../postal-mime-email.parser.js';
import { appleMail, gmailHtmlOnlyMail, gmailMail, outlookMail, plainMail } from './fixtures/synthetic-mail.js';

const parser = new PostalMimeEmailParser();
const bytes = (lines: readonly string[]): Uint8Array => new TextEncoder().encode(lines.join('\r\n'));

describe('PostalMimeEmailParser (ADR-0048 §6)', () => {
  it('reads the headers the adapter decides on, ids without angle brackets', async () => {
    const parsed = await parser.parse(
      bytes([
        'From: "Jane Doe" <Jane@Example.org>',
        'To: soporte@acme.example.com, "Bo" <bo@example.org>',
        'Cc: cy@example.org',
        'Subject: =?UTF-8?B?Q2Fmw6k=?=',
        'Message-ID: <abc@example.org>',
        'In-Reply-To: <p1@x>',
        'References: <p0@x>\r\n <p1@x>',
        'Auto-Submitted: auto-replied',
        'Precedence: bulk',
        'Authentication-Results: mx.google.com; dkim=pass header.d=example.org',
        'Authentication-Results: other.example; spf=pass',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Hello',
      ]),
    );
    expect(parsed).toMatchObject({
      messageId: 'abc@example.org',
      inReplyTo: ['p1@x'],
      references: ['p0@x', 'p1@x'],
      from: { address: 'Jane@Example.org', name: 'Jane Doe' },
      to: [{ address: 'soporte@acme.example.com', name: null }, { address: 'bo@example.org', name: 'Bo' }],
      cc: [{ address: 'cy@example.org', name: null }],
      subject: 'Café',
      autoSubmitted: 'auto-replied',
      precedence: 'bulk',
      deliveryReport: false,
      authenticationResults: ['mx.google.com; dkim=pass header.d=example.org', 'other.example; spf=pass'],
      text: 'Hello',
      html: null,
      quoteStart: null,
      attachments: [],
      signatureStart: null,
      signatureSource: null,
      inlineImages: [],
      cleaning: { links: 0, phones: 0, images: 0 },
    });
  });

  it('turns HTML-only mail into sanitized text: no scripts, styles, images or hidden elements, links as text and URL; the HTML is kept', async () => {
    const html = '<html><head><style>p{color:red}</style><script>alert(1)</script></head><body><p>Hola <a href="https://x.example/a">aquí</a><img src="https://t.example/p.gif"></p><div style="display: none">oculto</div><span hidden>escondido</span></body></html>';
    const parsed = await parser.parse(bytes(['From: a@example.org', 'Subject: x', 'Content-Type: text/html; charset=utf-8', '', html]));
    expect(parsed.text).toBe('Hola aquí [https://x.example/a]');
    expect(parsed.html?.trim()).toBe(html);
  });

  it('marks where the quoted history starts, and keeps it in the text', async () => {
    const parsed = await parser.parse(bytes(['From: a@example.org', 'Content-Type: text/plain; charset=utf-8', '', 'Gracias, ya funciona.', '', 'El lun, 12 oct 2026 a las 10:00, Soporte escribió:', '> Hola Jane', '> prueba de nuevo']));
    expect(parsed.text).toContain('> Hola Jane');
    expect(parsed.quoteStart).toBe(parsed.text.indexOf('El lun'));
  });

  it('recognizes a delivery status notification', async () => {
    const parsed = await parser.parse(bytes(['From: MAILER-DAEMON@example.org', 'Content-Type: multipart/report; report-type=delivery-status; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'failed', '--b--']));
    expect(parsed.deliveryReport).toBe(true);
  });

  it('hands over the files, inline images included, with their names', async () => {
    const parsed = await parser.parse(
      bytes([
        'From: a@example.org',
        'Content-Type: multipart/mixed; boundary=b',
        '',
        '--b',
        'Content-Type: text/plain',
        '',
        'See attached',
        '--b',
        'Content-Type: image/png; name=captura.png',
        'Content-Disposition: inline; filename=captura.png',
        'Content-ID: <img1>',
        'Content-Transfer-Encoding: base64',
        '',
        'iVBORw0KGgo=',
        '--b--',
      ]),
    );
    expect(parsed.attachments.map((file) => [file.filename, file.content.length])).toEqual([['captura.png', 8]]);
  });

  it('has no Message-ID nor addresses when the mail has none', async () => {
    const parsed = await parser.parse(bytes(['Subject: nada', '', 'x']));
    expect(parsed).toMatchObject({ messageId: null, from: null, to: [], cc: [], inReplyTo: [], references: [] });
  });
});

describe('PostalMimeEmailParser: cleaning and signature (ADR-0073 §1, §2)', () => {
  it('cleans a Gmail body: repeated link and phone gone, other links kept, the remote logo in the signature removed, the cid one located', async () => {
    const parsed = await parser.parse(gmailMail());
    expect(parsed.text).toBe(
      [
        'Hola, no puedo entrar al panel desde ayer.',
        'Pueden revisar https://app.acme.example/login?',
        'Mi jefe es Pedro <https://acme.example/pedro>.',
        '',
        'Saludos,',
        '',
        '-- ',
        'Jane Doe',
        'Jefa de Operaciones | Acme SpA',
        '+56 9 1234 5678',
        'www.acme.example',
        '[image: Logo]',
        '',
        'El lun, 12 oct 2026 a las 10:00, Soporte (<soporte@help.example>) escribió:',
        '',
        '> Hola Jane,',
        '> prueba de nuevo.',
      ].join('\n'),
    );
    expect(parsed.cleaning).toEqual({ links: 2, phones: 1, images: 1 });
    expect(parsed.inlineImages).toEqual([{ start: parsed.text.indexOf('[image: Logo]'), length: '[image: Logo]'.length, contentId: 'ii_logo01' }]);
    expect(parsed.signatureSource).toBe('html');
    expect(parsed.signatureStart).toBe(parsed.text.indexOf('-- '));
    expect(parsed.quoteStart).toBe(parsed.text.indexOf('El lun'));
  });

  it('keeps the content id of every file and marks the cid-referenced image as inline', async () => {
    const parsed = await parser.parse(gmailMail());
    expect(parsed.attachments.map(({ filename, contentId, inline }) => ({ filename, contentId, inline }))).toEqual([
      { filename: 'logo.png', contentId: 'ii_logo01', inline: true },
      { filename: 'factura.pdf', contentId: null, inline: false },
    ]);
  });

  it('finds the Gmail signature of an HTML-only body, which has no image markers', async () => {
    const parsed = await parser.parse(gmailHtmlOnlyMail());
    expect(parsed.signatureSource).toBe('html');
    expect(parsed.text.slice(parsed.signatureStart ?? 0)).toMatch(/^--\n\nJane Doe\n/);
    expect(parsed.text).toContain('Pueden revisar https://app.acme.example/login?\nMi jefe es Pedro [https://acme.example/pedro].');
    expect(parsed.cleaning).toEqual({ links: 2, phones: 1, images: 0 });
    expect(parsed.inlineImages).toEqual([]);
    expect(parsed.text).not.toContain('[image:');
  });

  it('finds the Outlook #Signature before the reply header', async () => {
    const parsed = await parser.parse(outlookMail());
    expect(parsed.signatureSource).toBe('html');
    expect(parsed.signatureStart).toBe(parsed.text.indexOf('Juan Pérez'));
    expect(parsed.quoteStart).not.toBeNull();
    expect(parsed.signatureStart).toBeLessThan(parsed.quoteStart ?? 0);
  });

  it('finds an Apple Mail signature, which has no mark, with the heuristic', async () => {
    const parsed = await parser.parse(appleMail());
    expect(parsed.signatureSource).toBe('heuristic');
    expect(parsed.signatureStart).toBe(parsed.text.indexOf('Ana Soto'));
    expect(parsed.quoteStart).toBe(parsed.text.indexOf('> On 12 Oct'));
  });

  it('finds a plain-text signature after "-- "', async () => {
    const parsed = await parser.parse(plainMail(['Hola, no funciona el login.', '', '-- ', 'Pedro', 'Acme SpA']));
    expect(parsed).toMatchObject({ signatureSource: 'delimiter', signatureStart: parsed.text.indexOf('-- ') });
  });

  it('removes a remote image marker inside the signature and keeps one in the body', async () => {
    const parsed = await parser.parse(plainMail(['Mire [image: captura] por favor.', '', 'Jane Doe', 'Acme SpA', '[image: Banner]', '+56 9 1234 5678']));
    expect(parsed.text).toBe('Mire [image: captura] por favor.\n\nJane Doe\nAcme SpA\n+56 9 1234 5678');
    expect(parsed).toMatchObject({ signatureSource: 'heuristic', signatureStart: parsed.text.indexOf('Jane Doe'), inlineImages: [], cleaning: { links: 0, phones: 0, images: 1 } });
  });

  it('leaves a message without signature alone', async () => {
    const parsed = await parser.parse(plainMail(['Hola.', '', 'El error aparece en https://app.acme.example/reports cuando filtro por fecha y luego la página queda en blanco.']));
    expect(parsed).toMatchObject({ signatureStart: null, signatureSource: null, cleaning: { links: 0, phones: 0, images: 0 } });
  });
});
