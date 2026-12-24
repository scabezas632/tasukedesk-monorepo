import { describe, expect, it } from 'vitest';
import { PostalMimeEmailParser } from '../postal-mime-email.parser.js';
import { alternativeMail, appleMail, gmailHtmlOnlyMail, gmailMail, outlookMail, outlookPastedImagesMail, plainMail } from './fixtures/synthetic-mail.js';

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
      quotedMessages: [],
      forwardsQuoted: false,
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

describe('PostalMimeEmailParser: the pictures Outlook pastes (ADR-0166 §3)', () => {
  it('writes each `[cid:…]` of a file of the mail as the marker the ticket knows, resolved to that very file', async () => {
    // The second picture first: the Content-ID decides, never the order nor the name, which both share.
    const parsed = await parser.parse(outlookPastedImagesMail(['Sale este error:', '[cid:05c2b502-d5e8-46de-85a2-ba3a35d3054b][cid:e8eef733-09bc-459b-8e43-d188bcb01c15]', 'Gracias']));
    expect(parsed.text).toBe('Sale este error:\n[image: image.png][image: image.png]\nGracias');
    const first = parsed.text.indexOf('[image:');
    expect(parsed.inlineImages).toEqual([
      { start: first, length: 18, contentId: '05c2b502-d5e8-46de-85a2-ba3a35d3054b' },
      { start: first + 18, length: 18, contentId: 'e8eef733-09bc-459b-8e43-d188bcb01c15' },
    ]);
  });

  it('leaves a `[cid:…]` of no file of the mail as the text it is', async () => {
    const parsed = await parser.parse(outlookPastedImagesMail(['Mira [cid:image009.png@01DA0000] aquí']));
    expect(parsed.text).toBe('Mira [cid:image009.png@01DA0000] aquí');
    expect(parsed.inlineImages).toEqual([]);
  });

  it('locates the picture in a mail with no HTML too, and measures the signature and the quote on the text as it is left', async () => {
    const mail = new TextEncoder().encode(
      ['From: juan@acme.example', 'Content-Type: multipart/related; boundary=r', '', '--r', 'Content-Type: text/plain; charset=UTF-8', '', 'Sale esto: [cid:Shot@1]', '', '-- ', 'Juan', '', '> Hola Juan', '--r', 'Content-Type: image/png; name="shot.png"', 'Content-ID: <shot@1>', '', 'x', '--r--'].join('\r\n'),
    );
    const parsed = await parser.parse(mail);
    expect(parsed.text).toBe('Sale esto: [image: shot.png]\n\n-- \nJuan\n\n> Hola Juan');
    expect(parsed.inlineImages).toEqual([{ start: 11, length: 17, contentId: 'shot@1' }]);
    expect(parsed.attachments[0]?.inline).toBe(true);
    expect([parsed.signatureStart, parsed.quoteStart]).toEqual([parsed.text.indexOf('-- '), parsed.text.indexOf('> Hola')]);
  });
});

describe('PostalMimeEmailParser: link marks (ADR-0108 §4)', () => {
  const URL_A = 'https://x.example/a?b=1';
  const RECOVERY = `Hola, usa el enlace de recuperación <${URL_A}> para entrar.`;
  const RECOVERY_HTML = `<div dir="ltr">Hola, usa el <a href="${URL_A}">enlace de recuperación</a> para entrar.</div>`;
  /** The mark of `label` followed by ` <href>` (or ` [href]`) in `text`, from its first occurrence after `from`. */
  const markOf = (text: string, label: string, href: string, from = 0) => {
    const start = text.indexOf(label, from);
    const hiddenStart = start + label.length;
    return { start, length: label.length, hiddenStart, hiddenLength: text.indexOf(href, hiddenStart) + href.length + 1 - hiddenStart, href };
  };
  /** What the panel would show: every marked text without its address. */
  const shown = (text: string, links: ReadonlyArray<{ hiddenStart: number; hiddenLength: number }>): string =>
    [...links].reverse().reduce((out, link) => out.slice(0, link.hiddenStart) + out.slice(link.hiddenStart + link.hiddenLength), text);

  it('marks a link whose text/plain `text <url>` agrees with the `<a href>` of the HTML', async () => {
    const parsed = await parser.parse(alternativeMail([RECOVERY], RECOVERY_HTML));
    expect(parsed.text).toBe(RECOVERY);
    expect(parsed.links).toEqual([markOf(parsed.text, 'enlace de recuperación', URL_A)]);
    expect(shown(parsed.text, parsed.links)).toBe('Hola, usa el enlace de recuperación para entrar.');
  });

  it.each([
    ['the text differs', `<div>Hola, usa el <a href="${URL_A}">enlace de acceso</a> para entrar.</div>`],
    ['the address differs', '<div>Hola, usa el <a href="https://x.example/a?b=2">enlace de recuperación</a> para entrar.</div>'],
    ['the HTML link is not a web one', '<div>Hola, usa el <a href="javascript:go()">enlace de recuperación</a> para entrar.</div>'],
  ])('marks nothing, and keeps the URL, when %s', async (_case, html) => {
    const parsed = await parser.parse(alternativeMail([RECOVERY], html));
    expect(parsed.text).toBe(RECOVERY);
    expect(parsed.links).toEqual([]);
  });

  it('marks nothing for a mailto link, nor for text-only mail', async () => {
    const mailto = await parser.parse(alternativeMail(['Escribe a Jane <mailto:jane@acme.example>'], '<div>Escribe a <a href="mailto:jane@acme.example">Jane</a></div>'));
    expect(mailto.links).toEqual([]);
    expect((await parser.parse(plainMail([RECOVERY]))).links).toEqual([]);
  });

  it('marks nothing for a link the cleaning already removed because its text is the URL, and marks the others', async () => {
    const parsed = await parser.parse(gmailMail());
    expect(parsed.text).toContain('Pueden revisar https://app.acme.example/login?');
    expect(parsed.links).toEqual([markOf(parsed.text, 'Pedro', 'https://acme.example/pedro')]);
  });

  it('marks several links, inside the signature and the quote too, measured on the cleaned text after a removed image', async () => {
    const lines = [
      `Hola, usa el enlace de recuperación <${URL_A}> o la ayuda <https://x.example/help>.`,
      '',
      '-- ',
      'Jane Doe',
      '[image: Banner]',
      'Nuestra web <https://acme.example/>',
      '',
      'El lun, 12 oct 2026 a las 10:00, Soporte (<soporte@help.example>) escribió:',
      '',
      '> Prueba el portal <https://x.example/portal>',
    ];
    const html =
      `<div dir="ltr">Hola, usa el <a href="${URL_A}">enlace de recuperación</a> o <a href="https://x.example/help">la ayuda</a>.</div><div><br></div>` +
      '<span class="gmail_signature_prefix">-- </span><br><div class="gmail_signature"><div>Jane Doe</div><div><img src="https://cdn.acme.example/banner.png" alt="Banner"></div>' +
      '<div><a href="https://acme.example/">Nuestra web</a></div></div><br><div class="gmail_quote"><div class="gmail_attr">El lun, 12 oct 2026 a las 10:00, Soporte escribió:</div>' +
      '<blockquote class="gmail_quote">Prueba el <a href="https://x.example/portal">portal</a></blockquote></div>';
    const parsed = await parser.parse(alternativeMail(lines, html));
    expect(parsed.text).not.toContain('[image: Banner]');
    expect(parsed.signatureStart).toBe(parsed.text.indexOf('-- '));
    expect(parsed.links).toEqual([
      markOf(parsed.text, 'enlace de recuperación', URL_A),
      markOf(parsed.text, 'la ayuda', 'https://x.example/help'),
      markOf(parsed.text, 'Nuestra web', 'https://acme.example/'),
      markOf(parsed.text, 'portal', 'https://x.example/portal', parsed.text.indexOf('> Prueba')),
    ]);
    expect(shown(parsed.text, parsed.links)).toContain('Hola, usa el enlace de recuperación o la ayuda.\n\n-- \nJane Doe\nNuestra web\n');
  });

  it('matches text and HTML after both are normalized to NFC', async () => {
    const decomposed = 'recuperacio\u0301n';
    const parsed = await parser.parse(alternativeMail([RECOVERY.replace('recuperación', decomposed)], RECOVERY_HTML.replace('recuperación', decomposed)));
    expect(parsed.text).toBe(RECOVERY);
    expect(parsed.links).toEqual([markOf(parsed.text, 'enlace de recuperación', URL_A)]);
  });

  it('marks the links of HTML-only mail, whose text writes them as `text [url]`', async () => {
    const parsed = await parser.parse(gmailHtmlOnlyMail());
    expect(parsed.links).toEqual([markOf(parsed.text, 'Pedro', 'https://acme.example/pedro')]);
    expect(parsed.text.slice(parsed.links[0]?.hiddenStart, (parsed.links[0]?.hiddenStart ?? 0) + (parsed.links[0]?.hiddenLength ?? 0))).toBe(' [https://acme.example/pedro]');
  });
});

// ADR-0145 §5: the answer to the e-mail that carried the link of a request quotes it; the API keeps it neither in the message nor in the copy of the original.
describe('the link of a field request in the quote of an answer', () => {
  const LINK = `https://api.desk.example.com/v1/public/field-requests/k7Qm2x-n9RtB4s_w8YpZcA`;
  const answer = (parts: readonly string[]): Uint8Array => bytes(['From: jane@example.org', 'To: soporte@acme.example.com', 'Subject: Re: Datos', 'Message-ID: <a@example.org>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="b"', '', ...parts, '--b--', '']);
  const textPart = ['--b', 'Content-Type: text/plain; charset=utf-8', '', 'Es la F-1.', '', 'El lun, 14 dic 2026, Soporte <soporte@acme.example.com> escribió:', '', '> Complétalos aquí:', `> ${LINK}`, '> Gracias'];
  const htmlPart = ['--b', 'Content-Type: text/html; charset=utf-8', '', `<div>Es la F-1.</div><div class="gmail_quote">El lun, 14 dic 2026, Soporte escribió:<blockquote>Complétalos aquí:<br><a href="${LINK}">${LINK.replace('desk.', 'desk.<wbr>')}</a><br>Gracias</blockquote></div>`];

  it.each<[string, readonly string[]]>([['both parts', [...textPart, ...htmlPart]], ['only the HTML', htmlPart], ['only the text', textPart]])('is in nothing the parser answers: %s', async (_, parts) => {
    const parsed = await parser.parse(answer(parts));
    const kept = JSON.stringify({ text: parsed.text, html: parsed.html, links: parsed.links });
    expect(kept).not.toContain('field-requests');
    expect(kept).not.toContain('k7Qm2x');
    expect(parsed.text).toContain('Es la F-1.');
    expect(parsed.text).toContain('Gracias');
    expect(parsed.quoteStart).not.toBeNull(); // measured on the text that is kept
    expect(parsed.text.slice(0, parsed.quoteStart ?? 0)).toContain('Es la F-1.');
    expect(parsed.text.slice(0, parsed.quoteStart ?? 0)).not.toContain('Complétalos');
  });
});

describe('PostalMimeEmailParser: a body written to be slow to read', () => {
  const HTML = (text: string): string => `<div>${text.replaceAll('\n', '<br>')}</div>`;

  it.each<[string, string]>([
    ['spaces', ' '.repeat(100_000)],
    ['tabs', '\t'.repeat(100_000)],
    ['no-break spaces', '\u00a0'.repeat(100_000)],
    ['empty lines', '\n'.repeat(30_000)],
    ['blank lines', ' \n'.repeat(30_000)],
    ['starts of a quote line', '\nOp schreef'.repeat(20_000)],
  ])('reads %s by the tens of thousands in a few seconds, and keeps what surrounds them', async (_, run) => {
    const text = `Hola, no funciona.${run}Gracias`;
    for (const mail of [plainMail([text]), alternativeMail([text], HTML(text))]) {
      const started = performance.now();
      const parsed = await new PostalMimeEmailParser().parse(mail);
      expect(performance.now() - started).toBeLessThan(4000);
      expect(parsed.text).toBe(text);
      expect(parsed.quoteStart).toBeNull();
    }
  });
});
