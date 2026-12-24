/**
 * Synthetic inbound e-mails shaped like the ones Gmail, Outlook and Apple Mail send (ADR-0073 §5): never real mail, every name, address and number
 * is made up. Each builder returns the raw RFC 5322 bytes.
 */
const crlf = (lines: readonly string[]): Uint8Array => new TextEncoder().encode(lines.join('\r\n'));
const base64Png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export const GMAIL_TEXT = [
  'Hola, no puedo entrar al panel desde ayer.',
  'Pueden revisar https://app.acme.example/login <https://app.acme.example/login>?',
  'Mi jefe es Pedro <https://acme.example/pedro>.',
  '',
  'Saludos,',
  '',
  '-- ',
  'Jane Doe',
  'Jefa de Operaciones | Acme SpA',
  '+56 9 1234 5678 <+56912345678>',
  'www.acme.example <https://www.acme.example/>',
  '[image: Logo]',
  '[image: Banner]',
  '',
  'El lun, 12 oct 2026 a las 10:00, Soporte (<soporte@help.example>) escribió:',
  '',
  '> Hola Jane,',
  '> prueba de nuevo.',
].join('\n');

export const GMAIL_HTML =
  '<div dir="ltr"><div>Hola, no puedo entrar al panel desde ayer.</div><div>Pueden revisar <a href="https://app.acme.example/login">https://app.acme.example/login</a>?</div>' +
  '<div>Mi jefe es <a href="https://acme.example/pedro">Pedro</a>.</div><div><br></div><div>Saludos,</div><div><br></div>' +
  '<span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature"><div dir="ltr">Jane Doe' +
  '<div>Jefa de Operaciones | Acme SpA</div><div><a href="tel:+56912345678">+56 9 1234 5678</a></div><div><a href="https://www.acme.example/">www.acme.example</a></div>' +
  '<div><img src="cid:ii_logo01" alt="Logo" width="96"></div><div><img src="https://cdn.acme.example/banner.png" alt="Banner"></div></div></div></div><br>' +
  '<div class="gmail_quote"><div dir="ltr" class="gmail_attr">El lun, 12 oct 2026 a las 10:00, Soporte (&lt;soporte@help.example&gt;) escribió:<br></div>' +
  '<blockquote class="gmail_quote">Hola Jane,<br>prueba de nuevo.</blockquote></div>';

/** Gmail: `multipart/related` (text/plain + HTML, and the signature logo as a `cid:` image) inside `multipart/mixed` with a PDF. */
export const gmailMail = (): Uint8Array =>
  crlf([
    'From: Jane Doe <jane@acme.example>',
    'To: soporte@help.example',
    'Subject: Re: No puedo entrar',
    'Content-Type: multipart/mixed; boundary=mixed',
    '',
    '--mixed',
    'Content-Type: multipart/related; boundary=related',
    '',
    '--related',
    'Content-Type: multipart/alternative; boundary=alt',
    '',
    '--alt',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    ...GMAIL_TEXT.split('\n'),
    '--alt',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    GMAIL_HTML,
    '--alt--',
    '--related',
    'Content-Type: image/png; name="logo.png"',
    'Content-Disposition: inline; filename="logo.png"',
    'Content-ID: <ii_logo01>',
    'Content-Transfer-Encoding: base64',
    '',
    base64Png,
    '--related--',
    '--mixed',
    'Content-Type: application/pdf; name="factura.pdf"',
    'Content-Disposition: attachment; filename="factura.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    'JVBERi0xLjQK',
    '--mixed--',
  ]);

/** Gmail without a text/plain part: the body comes from the HTML, which has no `[image: …]` markers. */
export const gmailHtmlOnlyMail = (): Uint8Array =>
  crlf(['From: Jane Doe <jane@acme.example>', 'Subject: x', 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', GMAIL_HTML]);

/** Outlook, HTML only: `#Signature` and the reply header `#divRplyFwdMsg`. */
export const outlookMail = (): Uint8Array =>
  crlf([
    'From: Juan Perez <juan@acme.example>',
    'Subject: RE: reporte',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    '<html><body><div>Buenos días, el reporte no carga desde el lunes.</div><div><br></div>' +
      '<div id="Signature"><div>Juan Pérez</div><div>Analista | Acme SpA</div><div>Tel. +56 2 2345 6789</div></div>' +
      '<hr style="display:inline-block;width:98%"><div id="divRplyFwdMsg" dir="ltr"><b>From:</b> Soporte &lt;soporte@help.example&gt;<br><b>Sent:</b> Monday, October 12, 2026 10:00 AM<br>' +
      '<b>To:</b> Juan Perez &lt;juan@acme.example&gt;<br><b>Subject:</b> Re: reporte</div><div>Hola Juan, prueba de nuevo.</div></body></html>',
  ]);

/** Apple Mail: no signature mark in the HTML, the quote in `blockquote[type=cite]`, the text/plain quoted with `>`. */
export const appleMail = (): Uint8Array =>
  crlf([
    'From: Ana Soto <ana@acme.example>',
    'Subject: Re: factura',
    'Content-Type: multipart/alternative; boundary=alt',
    '',
    '--alt',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    'Hola, adjunto la factura que no se puede pagar.',
    '',
    'Ana Soto',
    'Finanzas, Acme SpA',
    '+56 9 8765 4321',
    '',
    '> On 12 Oct 2026, at 10:00, Soporte <soporte@help.example> wrote:',
    '> ',
    '> Hola Ana, prueba de nuevo.',
    '--alt',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    '<html><body><div>Hola, adjunto la factura que no se puede pagar.</div><div><br></div><div>Ana Soto</div><div>Finanzas, Acme SpA</div><div>+56 9 8765 4321</div>' +
      '<div><br><blockquote type="cite"><div>On 12 Oct 2026, at 10:00, Soporte &lt;soporte@help.example&gt; wrote:</div><div>Hola Ana, prueba de nuevo.</div></blockquote></div></body></html>',
    '--alt--',
  ]);

/** Plain text only. */
export const plainMail = (lines: readonly string[], subject = 'x'): Uint8Array =>
  crlf(['From: Pedro <pedro@acme.example>', `Subject: ${subject}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', ...lines]);

/** `multipart/alternative` with the given text/plain lines and HTML, both UTF-8: the shape of a Gmail or Outlook mail without files. */
export const alternativeMail = (lines: readonly string[], html: string): Uint8Array =>
  crlf([
    'From: Jane Doe <jane@acme.example>',
    'Subject: x',
    'Content-Type: multipart/alternative; boundary=alt',
    '',
    '--alt',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    ...lines,
    '--alt',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    html,
    '--alt--',
  ]);

/** Outlook on the web: two pasted pictures, both named `image.png`, which its text/plain writes as `[cid:<Content-ID>]` (ADR-0166 §3). */
export const outlookPastedImagesMail = (text: readonly string[]): Uint8Array =>
  crlf([
    'From: Juan Perez <juan@acme.example>',
    'Subject: Error al firmar',
    'Content-Type: multipart/related; boundary=related',
    '',
    '--related',
    'Content-Type: multipart/alternative; boundary=alt',
    '',
    '--alt',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    ...text,
    '--alt',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    '<html><body><div><img src="cid:E8EEF733-09bc-459b-8e43-d188bcb01c15"><img src="cid:05c2b502-d5e8-46de-85a2-ba3a35d3054b"></div></body></html>',
    '--alt--',
    ...['e8eef733-09bc-459b-8e43-d188bcb01c15', '05c2b502-d5e8-46de-85a2-ba3a35d3054b'].flatMap((contentId) => [
      '--related',
      'Content-Type: image/png; name="image.png"',
      'Content-Disposition: inline; filename="image.png"',
      `Content-ID: <${contentId}>`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Png,
    ]),
    '--related--',
  ]);
