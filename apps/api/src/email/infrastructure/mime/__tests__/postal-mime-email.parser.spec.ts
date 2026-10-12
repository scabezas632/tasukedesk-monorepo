import { describe, expect, it } from 'vitest';
import { PostalMimeEmailParser } from '../postal-mime-email.parser.js';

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
