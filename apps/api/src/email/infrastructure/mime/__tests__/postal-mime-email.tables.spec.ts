import { describe, expect, it } from 'vitest';
import { htmlToText } from '../../../../shared/infrastructure/text/html-to-text.js';
import { PostalMimeEmailParser } from '../postal-mime-email.parser.js';
import { alternativeMail, gmailHtmlOnlyMail, outlookMail } from './fixtures/synthetic-mail.js';

const parser = new PostalMimeEmailParser();
const crlf = (lines: readonly string[]): Uint8Array => new TextEncoder().encode(lines.join('\r\n'));
const TABLE = '<table><tr><th>Código</th><th>Nombre</th></tr><tr><td>1001</td><td>Ana Pérez</td></tr></table>';
const ALIGNED = 'Código   Nombre\n1001     Ana Pérez';
/** What the customer's mail program writes in the text/plain part for that table: one cell per line. */
const BROKEN_TEXT = ['Hola, estos son los datos:', '', 'Código', 'Nombre', '1001', 'Ana Pérez', '', 'Gracias'];
const marked = (parsed: { text: string; tables: ReadonlyArray<{ start: number; length: number }> }): string[] => parsed.tables.map((mark) => parsed.text.slice(mark.start, mark.start + mark.length));

describe('PostalMimeEmailParser: tables in columns (ADR-0137 §1, §3, §5)', () => {
  it('builds the body from the HTML when it has a data table, even if there is a text/plain part, and marks the table', async () => {
    const parsed = await parser.parse(alternativeMail(BROKEN_TEXT, `<div>Hola, estos son los datos:</div>${TABLE}<div>Gracias</div>`));
    expect(parsed.text).toBe(`Hola, estos son los datos:\n\n${ALIGNED}\n\nGracias`);
    expect(marked(parsed)).toEqual([ALIGNED]);
    expect(parsed.quoteStart).toBeNull();
    expect(parsed.signatureStart).toBeNull();
    expect(parsed.html).toContain('<table>');
  });

  it('keeps the text/plain part when the HTML has no data table, with no table marks: a signature table, a one-row table', async () => {
    const html = '<div>Hola</div><table><tr><td><img src="https://cdn.example/logo.png"></td><td>Jane Doe<br>Operaciones</td></tr></table><table><tr><td>a</td><td>b</td></tr></table>';
    const parsed = await parser.parse(alternativeMail(['Hola', '', 'Jane Doe', 'Operaciones', 'a b'], html));
    expect(parsed.text).toBe('Hola\n\nJane Doe\nOperaciones\na b');
    expect(parsed.tables).toEqual([]);
  });

  it('keeps a text/plain body without HTML exactly as it was, with no table marks', async () => {
    const parsed = await parser.parse(crlf(['From: Pedro <pedro@acme.example>', 'Content-Type: text/plain; charset=UTF-8', '', 'Código  Nombre', '1001    Ana']));
    expect(parsed.text).toBe('Código  Nombre\n1001    Ana');
    expect(parsed.tables).toEqual([]);
  });

  it('converts an HTML-only body with no data table exactly as before, layout tables included (ADR-0137 §1-2: in any other case nothing changes)', async () => {
    const html = '<table><tr><td><img src="https://cdn.example/logo.png"></td><td>Jane Doe<br>Operaciones</td></tr></table><table><tr><td>a</td><td>b</td></tr></table>';
    const parsed = await parser.parse(crlf(['From: a@example.org', 'Content-Type: text/html; charset=utf-8', '', html]));
    expect(parsed.text).toBe(htmlToText(html));
    expect(parsed.tables).toEqual([]);
  });

  it('turns an HTML-only mail with a data table into columns, and still drops what ADR-0048 §6 drops', async () => {
    const html = `<style>p{color:red}</style><script>alert(1)</script><p>Hola <a href="https://x.example/a">aquí</a><img src="https://t.example/p.gif"></p><div style="display:none">oculto</div>${TABLE}`;
    const parsed = await parser.parse(crlf(['From: a@example.org', 'Content-Type: text/html; charset=utf-8', '', html]));
    expect(parsed.text).toBe(`Hola aquí [https://x.example/a]\n\n${ALIGNED}`);
    expect(marked(parsed)).toEqual([ALIGNED]);
  });

  it('keeps the place of a cid image of a mail with a data table, as an image marker of the stored file, and the table after it', async () => {
    const mail = crlf([
      'From: Jane Doe <jane@acme.example>',
      'Content-Type: multipart/related; boundary=related',
      '',
      '--related',
      'Content-Type: multipart/alternative; boundary=alt',
      '',
      '--alt',
      'Content-Type: text/plain; charset=UTF-8',
      '',
      ...BROKEN_TEXT,
      '--alt',
      'Content-Type: text/html; charset=UTF-8',
      '',
      `<div>Esta es la captura:</div><div><img src="cid:cap01" alt="Captura"></div>${TABLE}`,
      '--alt--',
      '--related',
      'Content-Type: image/png; name="captura.png"',
      'Content-Disposition: inline; filename="captura.png"',
      'Content-ID: <cap01>',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgo=',
      '--related--',
    ]);
    const parsed = await parser.parse(mail);
    expect(parsed.text).toBe(`Esta es la captura:\n[image: Captura]\n\n${ALIGNED}`);
    expect(parsed.inlineImages).toEqual([{ start: 'Esta es la captura:\n'.length, length: '[image: Captura]'.length, contentId: 'cap01' }]);
    expect(marked(parsed)).toEqual([ALIGNED]);
    expect(parsed.attachments.map((file) => [file.filename, file.inline])).toEqual([['captura.png', true]]);
  });

  it('drops an image that is no stored file, and names the image by its file name when it has no alt', async () => {
    const mail = crlf([
      'From: a@example.org',
      'Content-Type: multipart/related; boundary=r',
      '',
      '--r',
      'Content-Type: text/html; charset=UTF-8',
      '',
      `<p>A <img src="https://t.example/p.gif"> B <img src="cid:c1"></p>${TABLE}`,
      '--r',
      'Content-Type: image/png; name="foto.png"',
      'Content-Disposition: inline; filename="foto.png"',
      'Content-ID: <c1>',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgo=',
      '--r--',
    ]);
    const parsed = await parser.parse(mail);
    expect(parsed.text.startsWith('A  B [image: foto.png]\n\n')).toBe(true);
    expect(parsed.inlineImages).toEqual([{ start: 'A  B '.length, length: '[image: foto.png]'.length, contentId: 'c1' }]);
  });

  it('measures the link marks on the text that comes from the HTML, and leaves the address of a link in a table where it is', async () => {
    const html = `<p>Mira <a href="https://acme.example/p">la guía</a></p><table><tr><th>Doc</th><th>Estado</th></tr><tr><td><a href="https://acme.example/d1">Contrato</a></td><td>ok</td></tr></table>`;
    const parsed = await parser.parse(alternativeMail(['x'], html));
    expect(parsed.text.startsWith('Mira la guía [https://acme.example/p]\n\n')).toBe(true);
    expect(parsed.links.map((link) => parsed.text.slice(link.start, link.start + link.length))).toEqual(['la guía', 'Contrato']);
    expect(marked(parsed)).toHaveLength(1);
  });
});

describe('PostalMimeEmailParser: the ADR-0073 cleaning on a body from the HTML (ADR-0137 §4)', () => {
  it('finds the Outlook signature and the «De: … Enviado: …» quote of a body from the HTML, and marks the table before them', async () => {
    const html =
      `<html><body><div>Buenos días, adjunto los datos:</div>${TABLE}<div><br></div>` +
      '<div id="Signature"><div>Juan Pérez</div><div>Analista | Acme SpA</div><div>Tel. +56 2 2345 6789</div></div>' +
      '<hr style="display:inline-block;width:98%"><div id="divRplyFwdMsg" dir="ltr"><b>De:</b> Soporte &lt;soporte@help.example&gt;<br><b>Enviado:</b> lunes, 12 de octubre de 2026 10:00<br>' +
      '<b>Para:</b> Juan Perez &lt;juan@acme.example&gt;<br><b>Asunto:</b> Re: reporte</div><div>Hola Juan, prueba de nuevo.</div></body></html>';
    const parsed = await parser.parse(alternativeMail(BROKEN_TEXT, html));
    expect(parsed.signatureSource).toBe('html');
    expect(parsed.signatureStart).toBe(parsed.text.indexOf('Juan Pérez'));
    expect(parsed.quoteStart).toBe(parsed.text.indexOf('-----')); // the rule above the headers is of the history (ADR-0167 §2)
    expect(marked(parsed)).toEqual([ALIGNED]);
    const [mark] = parsed.tables;
    expect((mark?.start ?? 0) + (mark?.length ?? 0)).toBeLessThanOrEqual(parsed.signatureStart ?? 0);
  });

  it('finds the Gmail signature and the gmail_quote of a body from the HTML, keeping the table of the quoted history out of the marks it cannot place', async () => {
    const html =
      `<div dir="ltr"><div>Hola, estos son los datos:</div>${TABLE}<div><br></div><div>Saludos,</div>` +
      '<div dir="ltr" class="gmail_signature"><div dir="ltr">Jane Doe<div>Jefa de Operaciones | Acme SpA</div></div></div><br>' +
      '<div class="gmail_quote"><div dir="ltr" class="gmail_attr">El lun, 12 oct 2026 a las 10:00, Soporte (&lt;soporte@help.example&gt;) escribió:<br></div>' +
      '<blockquote class="gmail_quote">Hola Jane,<br>prueba de nuevo.</blockquote></div>';
    const parsed = await parser.parse(alternativeMail(BROKEN_TEXT, html));
    expect(parsed.signatureSource).toBe('html');
    expect(parsed.text.slice(parsed.signatureStart ?? 0)).toMatch(/^Jane Doe\n/);
    expect(parsed.text.slice(parsed.quoteStart ?? 0)).toMatch(/^El lun, 12 oct 2026/);
    expect(marked(parsed)).toEqual([ALIGNED]);
  });

  it('finds the English gmail_quote («On … wrote:») of a body from the HTML too', async () => {
    const html =
      `<div dir="ltr"><div>Hi, here is the data:</div>${TABLE}<div><br></div><div>Thanks</div></div><br>` +
      '<div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Mon, Oct 12, 2026 at 10:00 AM Support &lt;support@help.example&gt; wrote:<br></div>' +
      '<blockquote class="gmail_quote">Hi Jane,<br>please try again.</blockquote></div>';
    const parsed = await parser.parse(alternativeMail(BROKEN_TEXT, html));
    expect(parsed.text.slice(parsed.quoteStart ?? 0)).toMatch(/^On Mon, Oct 12, 2026/);
    expect(marked(parsed)).toEqual([ALIGNED]);
  });

  it('drops a mark that crosses the start of the quoted history, and keeps the text whole', async () => {
    // the cells of the first column start with `>`, so the quote detector reads the rows of the table as quoted lines
    const crossing = '<table><tr><td>Fecha</td><td>Detalle</td></tr><tr><td>&gt; lunes</td><td>uno</td></tr><tr><td>&gt; martes</td><td>dos</td></tr></table>';
    const parsed = await parser.parse(alternativeMail(['x'], `<div>Hola</div>${crossing}`));
    expect(parsed.quoteStart).not.toBeNull();
    expect(parsed.text).toContain('Fecha      Detalle');
    expect(parsed.text).toContain('> martes');
    for (const mark of parsed.tables) {
      const quote = parsed.quoteStart ?? Infinity;
      expect(mark.start < quote && quote < mark.start + mark.length).toBe(false);
    }
    expect(parsed.tables).toEqual([]);
  });

  it('keeps the same text and signature for the mail of the existing fixtures that have no data table', async () => {
    const outlook = await parser.parse(outlookMail());
    expect(outlook.tables).toEqual([]);
    expect(outlook.signatureStart).toBe(outlook.text.indexOf('Juan Pérez'));
    const gmail = await parser.parse(gmailHtmlOnlyMail());
    expect(gmail.tables).toEqual([]);
    expect(gmail.signatureSource).toBe('html');
  });
});
