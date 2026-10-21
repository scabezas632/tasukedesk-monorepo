import { describe, expect, it } from 'vitest';
import { findSignature, heuristicSignatureStart, processImageMarkers, quoteStartOf, removeRepeatedLinks } from '../inbound-body.js';

describe('removeRepeatedLinks (ADR-0073 §1)', () => {
  it.each([
    ['www.acme.example <http://www.acme.example/>', 'www.acme.example'],
    ['acme.example/docs <https://acme.example/docs>', 'acme.example/docs'],
    ['https://acme.example/a <https://acme.example/a>', 'https://acme.example/a'],
    ['jane@acme.example <mailto:jane@acme.example>', 'jane@acme.example'],
    ['Web: WWW.Acme.example <https://www.acme.example>', 'Web: WWW.Acme.example'],
  ])('drops the URL when the visible text already is it: %s', (input, expected) => {
    expect(removeRepeatedLinks(input)).toEqual({ text: expected, links: 1, phones: 0 });
  });

  it.each([
    ['+56 9 1234 5678 <+56912345678>', '+56 9 1234 5678'],
    ['Cel: +56 (9) 1234-5678 <tel:+56912345678>', 'Cel: +56 (9) 1234-5678'],
  ])('drops a phone link with the same digits: %s', (input, expected) => {
    expect(removeRepeatedLinks(input)).toEqual({ text: expected, links: 0, phones: 1 });
  });

  it.each([
    'Haga clic aquí <https://acme.example/reset>',
    'acme.example <https://acme.example/other>',
    'myacme.example <https://acme.example>',
    '+56 9 1234 0000 <tel:+56912345678>',
  ])('keeps a link whose visible text is something else (ADR-0048 §6): %s', (input) => {
    expect(removeRepeatedLinks(input)).toEqual({ text: input, links: 0, phones: 0 });
  });

  it('cleans the `text [url]` form html-to-text writes, and keeps it when the text is something else', () => {
    expect(removeRepeatedLinks('www.acme.example [https://www.acme.example/] +56 9 1234 5678 [tel:+56912345678] aquí [https://x.example/a]')).toEqual({
      text: 'www.acme.example +56 9 1234 5678 aquí [https://x.example/a]',
      links: 1,
      phones: 1,
    });
  });

  it('cleans every repeated link of a multi-line body', () => {
    expect(removeRepeatedLinks('Hola\nacme.example <https://acme.example>\n+56 2 2345 6789 <tel:+56223456789>\nfin').text).toBe('Hola\nacme.example\n+56 2 2345 6789\nfin');
  });

  it('reads only the end of the text before a link, with the same verdict as on the whole text', () => {
    const long = 'a'.repeat(500);
    expect(removeRepeatedLinks(`${long} acme.example <https://acme.example>`)).toEqual({ text: `${long} acme.example`, links: 1, phones: 0 });
    expect(removeRepeatedLinks(`${long}acme.example <https://acme.example>`).links).toBe(0); // no boundary before the text: not the URL
    expect(removeRepeatedLinks(`${long} +56 9 1234 5678 <+56912345678>`)).toEqual({ text: `${long} +56 9 1234 5678`, links: 0, phones: 1 });
    expect(removeRepeatedLinks('Cuenta 12 56 9 1234 5678 <+56912345678>').phones).toBe(0); // the digits before belong to the same number
    expect(removeRepeatedLinks(`+56 9 1234 5678${' '.repeat(300)}<+56912345678>`).phones).toBe(1); // the spaces before the link are not text
  });

  // Review R3-quadratic-link-cleaning: the cleaning runs on the whole body, before the 20,000-character cut, so it must stay linear.
  it('cleans a body of megabytes with tens of thousands of links in linear time', () => {
    const line = 'Ver acme.example/a <https://acme.example/a> o llamar al +56 9 1234 5678 <tel:+56912345678> y otra cosa <https://x.example/b>\n';
    const body = line.repeat(Math.ceil(2_000_000 / line.length));
    const started = performance.now();
    const cleaned = removeRepeatedLinks(body);
    const elapsed = performance.now() - started;
    expect(cleaned.links + cleaned.phones).toBe(2 * Math.ceil(2_000_000 / line.length));
    expect(elapsed).toBeLessThan(2_000); // generous: linear takes tens of milliseconds, the quadratic one took minutes
  });
});

describe('quoteStartOf', () => {
  it('finds the quoted history', () => {
    const text = 'Gracias.\n\nOn Mon, Oct 12, 2026 at 10:00 AM Soporte <s@x.example> wrote:\n> hola';
    expect(quoteStartOf(text)).toBe(text.indexOf('On Mon'));
  });
});

describe('heuristicSignatureStart (ADR-0073 §2.3)', () => {
  it('finds a closing block of short lines with a phone, after a blank line', () => {
    const text = 'No puedo entrar al sistema desde ayer, me dice clave incorrecta.\n\nJane Doe\nJefa de Operaciones\n+56 9 1234 5678';
    expect(heuristicSignatureStart(text)).toBe(text.indexOf('Jane Doe'));
  });

  it('starts after a closing line such as «Saludos,» in the last paragraph', () => {
    const text = 'Hola, no puedo entrar.\nSaludos,\nJane Doe\nwww.acme.example';
    expect(heuristicSignatureStart(text)).toBe(text.indexOf('Jane Doe'));
  });

  it('counts [image: …] markers as contact lines', () => {
    const text = 'Adjunto el error.\n\nJane Doe\nAcme SpA\n[image: Acme]';
    expect(heuristicSignatureStart(text)).toBe(text.indexOf('Jane Doe'));
  });

  it.each([
    ['a normal last paragraph with a URL', 'Hola.\n\nEl error aparece en https://app.acme.example/reports cuando filtro por fecha, y luego la página queda en blanco.'],
    ['a short message that is only the block', 'No puedo entrar\nhttps://app.acme.example'],
    ['two short lines without a closing', 'Hola.\n\nNo puedo entrar\nhttps://app.acme.example'],
    ['a sentence that mentions a phone', 'Hola.\n\nMe pueden llamar al +56 9 1234 5678\nhoy en la tarde'],
    ['a block with a long line', 'Hola.\n\nJane Doe\nJefa de Operaciones de la gerencia regional de clientes corporativos\n+56 9 1234 5678'],
    ['no contact line at all', 'Hola.\n\nJane Doe\nJefa de Operaciones\nAcme SpA'],
  ])('does not fold %s', (_, text) => {
    expect(heuristicSignatureStart(text)).toBeNull();
  });
});

describe('findSignature (ADR-0073 §2)', () => {
  const body = 'Hola, no funciona.\n\nJane Doe\nAcme SpA\n+56 9 1234 5678';

  it('prefers the HTML mark, located at the start of a line before the quote', () => {
    expect(findSignature(body, null, 'Jane Doe')).toEqual({ start: body.indexOf('Jane Doe'), source: 'html' });
  });

  it('includes a "-- " line right above the HTML-marked block', () => {
    const text = 'Hola.\n\n-- \nJane Doe\nAcme SpA';
    expect(findSignature(text, null, 'Jane Doe')).toEqual({ start: text.indexOf('-- '), source: 'html' });
  });

  it('includes a "--" line above the HTML-marked block across blank lines (HTML-only bodies)', () => {
    const text = 'Hola.\n\n--\n\nJane Doe\nAcme SpA';
    expect(findSignature(text, null, 'Jane Doe')).toEqual({ start: text.indexOf('--'), source: 'html' });
  });

  it('falls back to the delimiter when the HTML mark is not in the text', () => {
    const text = 'Hola, no funciona.\n\n--\nJane';
    expect(findSignature(text, null, 'Somebody Else')).toEqual({ start: text.indexOf('--'), source: 'delimiter' });
  });

  it('recognizes «Enviado desde…»', () => {
    const text = 'Hola, no funciona.\n\nEnviado desde mi iPhone';
    expect(findSignature(text, null, null)).toEqual({ start: text.indexOf('Enviado'), source: 'delimiter' });
  });

  it('falls back to the heuristic', () => {
    expect(findSignature(body, null, null)).toEqual({ start: body.indexOf('Jane Doe'), source: 'heuristic' });
  });

  it('only looks before the quote', () => {
    const text = 'Hola, no funciona.\n\nEl lun, 12 oct 2026 a las 10:00, Soporte escribió:\n> Jane Doe\n> --\n> x';
    expect(findSignature(text, text.indexOf('El lun'), 'Jane Doe')).toBeNull();
  });

  it('finds nothing in a plain message', () => {
    expect(findSignature('Hola, no funciona.', null, null)).toBeNull();
  });
});

describe('processImageMarkers (ADR-0073 §1)', () => {
  const logo = { alt: 'Logo', filename: 'logo.png', contentId: 'logo@acme' };

  it('keeps a marker matched to a stored cid image and records where it is', () => {
    const text = 'Hola\n[image: Logo]\nfin';
    const result = processImageMarkers(text, { signatureStart: null, images: [logo] });
    expect(result.text).toBe(text);
    expect(result.inlineImages).toEqual([{ start: 5, length: '[image: Logo]'.length, contentId: 'logo@acme' }]);
    expect(result.removed).toBe(0);
  });

  it('matches by alt first, then by file name, using each image once and in document order', () => {
    const images = [
      { alt: 'image.png', filename: 'image.png', contentId: 'a' },
      { alt: 'image.png', filename: 'image.png', contentId: 'b' },
      { alt: '', filename: 'chart.png', contentId: 'c' },
    ];
    const text = '[image: image.png] [image: chart.png] [image: image.png] [image: image.png]';
    const result = processImageMarkers(text, { signatureStart: null, images });
    expect(result.inlineImages.map((image) => image.contentId)).toEqual(['a', 'c', 'b']);
    expect(result.text).toBe(text);
  });

  it('removes an unmatched marker inside the signature, the whole line when alone, and maps later offsets', () => {
    const text = 'Hola\n\nJane\n[image: Remote]\n[image: Logo]\n+56 9 1234 5678';
    const result = processImageMarkers(text, { signatureStart: text.indexOf('Jane'), images: [logo] });
    expect(result.text).toBe('Hola\n\nJane\n[image: Logo]\n+56 9 1234 5678');
    expect(result.removed).toBe(1);
    expect(result.inlineImages).toEqual([{ start: result.text.indexOf('[image: Logo]'), length: 13, contentId: 'logo@acme' }]);
    expect(result.map(text.indexOf('Jane'))).toBe(6);
    expect(result.map(text.indexOf('+56'))).toBe(result.text.indexOf('+56'));
  });

  // Review R3-untested-last-line-cut: a marker alone on the last line takes the line break before it, so no blank line is left at the end.
  it('removes an unmatched marker alone on the last line of the signature with the line break before it', () => {
    const text = 'Hola\n\nJane\n[image: Banner]';
    const result = processImageMarkers(text, { signatureStart: text.indexOf('Jane'), images: [] });
    expect(result.text).toBe('Hola\n\nJane');
    expect(result.removed).toBe(1);
  });

  it('keeps an unmatched marker outside the signature', () => {
    const text = 'Mire [image: captura] por favor\n\nJane';
    const result = processImageMarkers(text, { signatureStart: text.indexOf('Jane'), images: [] });
    expect(result.text).toBe(text);
    expect(result.removed).toBe(0);
  });
});
