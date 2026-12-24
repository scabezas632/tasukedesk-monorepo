import { describe, expect, it } from 'vitest';
import { findSignature, heuristicSignatureStart, linkMarksOf, processImageMarkers, quoteStartOf, removeRepeatedLinks, repeatedLinkKind, placeCidMarkers } from '../inbound-body.js';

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

  it.each([
    ['+56 9 1234 5678 <tel:+56912345678>', '+56 9 1234 5678'],
    ['(2) 2345-6789 <tel:223456789>', '(2) 2345-6789'],
    ['Tel: +1 (415) 555-0100 <tel:+14155550100>', 'Tel: +1 (415) 555-0100'],
    ['Llamar al....   56 2 2345 6789 <tel:56223456789>', 'Llamar al....   56 2 2345 6789'],
  ])('drops the link of a phone as people write it: %s', (input, expected) => {
    expect(removeRepeatedLinks(input)).toEqual({ text: expected, links: 0, phones: 1 });
  });

  it('ends a phone at more than three phone characters in a row that are not digits: the digits before them are not part of it', () => {
    expect(removeRepeatedLinks('5 6 9 1 2 3 4 5 6 7 8 <tel:+56912345678>').phones).toBe(1);
    expect(removeRepeatedLinks('56    9 1234 5678 <tel:+56912345678>').phones).toBe(0);
    expect(removeRepeatedLinks('56    9 1234 5678 <tel:+912345678>').phones).toBe(1);
  });

  // Review R3-quadratic-link-cleaning, R3-phone-run-rescan: the cleaning runs on the whole body, before the 20,000-character cut, so a check before a
  // link reads a bounded end of the text, whatever comes before it.
  describe('reads a bounded end of the text before each link', () => {
    const reads = (target: string, text: string): number[] => {
      const lengths: number[] = [];
      repeatedLinkKind((length) => {
        lengths.push(length);
        return text.slice(-length);
      }, target);
      return lengths;
    };
    const separators = `${' .'.repeat(500_000)}1`; // a megabyte of phone characters with a single digit

    it('a phone: one read, four characters per digit and a margin, never the whole run', () => {
      for (const text of [separators, `9${separators}`, `+56 9 1234 5678`]) expect(reads('+56912345678', text)).toEqual([4 * 11 + 4]);
    });

    it('a URL: one read, the length of the URL and a margin', () => {
      expect(reads('https://acme.example/a', `${'x'.repeat(1_000_000)} acme.example/a`)).toEqual(['https://acme.example/a'.length + 64]);
    });
  });

  it('cleans a body with megabyte runs of dots and spaces before its phone links, and keeps those links', () => {
    const run = '. '.repeat(500_000);
    const body = `${run}1 <tel:+56912345678>\n${run}<tel:+56912345678> ${run}+56 9 1234 5678 <tel:+56912345678>`;
    const cleaned = removeRepeatedLinks(body);
    expect({ links: cleaned.links, phones: cleaned.phones }).toEqual({ links: 0, phones: 1 });
    expect(cleaned.text).toBe(`${run}1 <tel:+56912345678>\n${run}<tel:+56912345678> ${run}+56 9 1234 5678`);
  });

  it('cleans a body of megabytes with tens of thousands of links, each one', () => {
    const line = 'Ver acme.example/a <https://acme.example/a> o llamar al +56 9 1234 5678 <tel:+56912345678> y otra cosa <https://x.example/b>\n';
    const body = line.repeat(Math.ceil(2_000_000 / line.length));
    const cleaned = removeRepeatedLinks(body);
    expect(cleaned.links + cleaned.phones).toBe(2 * Math.ceil(2_000_000 / line.length));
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
    ['a block with an order number', 'Les escribo por el despacho.\n\nPedido 48213\nRetiro en tienda\n+56 9 1234 5678'],
    ['a block with an invoice number and an amount', 'Me cobraron dos veces.\nSaludos,\nFactura N° 0001-00012345\nTotal: $ 12.500\nwww.acme.example'],
    ['a block with a tracking code', 'El paquete no llega.\n\nSeguimiento CX123456789CL\nJane Doe\n+56 9 1234 5678'],
    ['a block with a short number after a label', 'Hola.\nSaludos,\nJane Doe\nCaso: 4821\nwww.acme.example'],
  ])('does not fold %s', (_, text) => {
    expect(heuristicSignatureStart(text)).toBeNull();
  });

  it('leaves a signature with a postal address unfolded, on purpose: customer content must never hide behind «Firma»', () => {
    const text = 'Hola, no puedo entrar.\nSaludos,\nJane Doe\nAv. Apoquindo 3000, piso 5\n+56 2 2345 6789';
    expect(heuristicSignatureStart(text)).toBeNull();
  });

  it.each([
    ['labelled phones', 'Hola, no puedo entrar.\n\nJane Doe\nTel. +56 2 2345 6789\nCel. (09) 1234-5678'],
    ['digits inside a URL and an address', 'Hola, no puedo entrar.\nSaludos,\nJane Doe\nhttps://acme.example/u/42\njane.doe2@acme.example'],
  ])('still folds a block whose only digits are %s', (_, text) => {
    expect(heuristicSignatureStart(text)).toBe(text.indexOf('Jane Doe'));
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

describe('placeCidMarkers (ADR-0166 §3)', () => {
  it('writes the marks Outlook leaves by the name of their file, and reads megabytes of broken ones without going back over them', () => {
    const files = [{ filename: 'image.png', contentId: 'A1@acme' }];
    expect(placeCidMarkers('[cid:[cid:a1@ACME] [cid:otro]', files)).toEqual({ text: '[cid:[image: image.png] [cid:otro]', located: [{ start: 5, contentId: 'A1@acme' }] });
    const started = performance.now();
    placeCidMarkers('[cid:'.repeat(400_000), files);
    expect(performance.now() - started).toBeLessThan(1500);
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

describe('linkMarksOf (ADR-0108 §4)', () => {
  const URL_A = 'https://x.example/a?b=1';
  const markOf = (text: string, label: string, href: string, from = 0) => {
    const start = text.indexOf(`${label} `, from);
    const hiddenStart = start + label.length;
    const hiddenEnd = text.indexOf(href, hiddenStart) + href.length + 1;
    return { start, length: label.length, hiddenStart, hiddenLength: hiddenEnd - hiddenStart, href };
  };

  it('marks a `text <url>` whose text and address are those of a link of the HTML', () => {
    const text = `Usa el enlace de recuperación <${URL_A}> hoy.`;
    expect(linkMarksOf(text, [{ text: 'enlace de recuperación', href: URL_A }])).toEqual([markOf(text, 'enlace de recuperación', URL_A)]);
  });

  it('marks the `text [url]` that html-to-text writes for HTML-only mail', () => {
    const text = `Hola aquí [${URL_A}]`;
    expect(linkMarksOf(text, [{ text: 'aquí', href: URL_A }])).toEqual([{ start: 5, length: 4, hiddenStart: 9, hiddenLength: URL_A.length + 3, href: URL_A }]);
  });

  it('marks every link, the same one more than once too', () => {
    const text = `Ver uno <${URL_A}> y dos <https://x.example/b>, de nuevo uno <${URL_A}>.`;
    const anchors = [{ text: 'uno', href: URL_A }, { text: 'dos', href: 'https://x.example/b' }];
    const second = text.indexOf('uno', 10);
    expect(linkMarksOf(text, anchors)).toEqual([markOf(text, 'uno', URL_A), markOf(text, 'dos', 'https://x.example/b'), markOf(text, 'uno', URL_A, second)]);
  });

  it('matches the text with its whitespace collapsed, and measures the run of spaces as written', () => {
    const text = `Usa el enlace  de\u00a0recuperación\t<${URL_A}>`;
    expect(linkMarksOf(text, [{ text: 'enlace de recuperación', href: URL_A }])).toEqual([{ start: 7, length: 23, hiddenStart: 30, hiddenLength: URL_A.length + 3, href: URL_A }]);
  });

  it.each([
    ['the text differs', `Usa el enlace de pago <${URL_A}>`, [{ text: 'enlace de recuperación', href: URL_A }]],
    ['the address differs', `Usa el enlace de recuperación <${URL_A}>`, [{ text: 'enlace de recuperación', href: 'https://x.example/a?b=2' }]],
    ['the address differs only in a trailing slash', 'Ver la ayuda <https://x.example/>', [{ text: 'la ayuda', href: 'https://x.example' }]],
    ['the text is a word cut in half', `Usa el enlace <${URL_A}>`, [{ text: 'lace', href: URL_A }]],
    ['the text starts on an earlier line', `Usa el enlace de\nrecuperación <${URL_A}>`, [{ text: 'enlace de recuperación', href: URL_A }]],
    ['two links of that address have texts that both fit', `Haz clic aquí <${URL_A}>`, [{ text: 'aquí', href: URL_A }, { text: 'clic aquí', href: URL_A }]],
    ['the address is not a web one', 'Escribe a Jane <mailto:jane@acme.example>', [{ text: 'Jane', href: 'mailto:jane@acme.example' }]],
    ['the HTML has no links', `Usa el enlace <${URL_A}>`, []],
  ])('marks nothing when %s', (_case, text, anchors) => {
    expect(linkMarksOf(text, anchors)).toEqual([]);
  });

  it('marks one of two links of the same address whose texts agree on the same span', () => {
    const text = `Haz clic aquí <${URL_A}>`;
    expect(linkMarksOf(text, [{ text: 'aquí', href: URL_A }, { text: 'aquí', href: URL_A }])).toEqual([markOf(text, 'aquí', URL_A)]);
  });
});

describe('the image markers of a long body', () => {
  it('reads megabytes of broken ones without going back over them, and the whole ones after them', () => {
    const images = [{ alt: 'Logo', filename: 'logo.png', contentId: 'a1@acme' }];
    const broken = '[image: '.repeat(100_000);
    const text = `${broken}\n[image: Logo] [image: [image: Logo]`;
    const started = performance.now();
    const { inlineImages, text: kept } = processImageMarkers(text, { signatureStart: null, images });
    expect(performance.now() - started).toBeLessThan(1500);
    expect(inlineImages).toEqual([{ start: broken.length + 1, length: '[image: Logo]'.length, contentId: 'a1@acme' }]);
    expect(kept).toBe(text);
  });
});

describe('a body of megabytes on one line', () => {
  const TIMES = 100_000;
  const quickly = <T>(read: () => T): T => {
    const started = performance.now();
    const value = read();
    expect(performance.now() - started).toBeLessThan(2500);
    return value;
  };

  it('looks for the signature the HTML marks once per line, not once per time its words are in it', () => {
    expect(quickly(() => findSignature(`Hola\n${'y Jane '.repeat(TIMES * 2)}`, null, 'Jane'))).toBeNull();
    const text = `Hola Jane\n  Jane Doe, Jane\ny Jane${' Jane'.repeat(TIMES)}`;
    expect(quickly(() => findSignature(text, null, 'Jane'))).toEqual({ start: text.indexOf('  Jane'), source: 'html' });
  });

  it('removes the markers without a stored image of a signature', () => {
    const { text, removed } = quickly(() => processImageMarkers(`Hola\nx${' [image: Logo]'.repeat(TIMES)}`, { signatureStart: 5, images: [] }));
    expect({ text, removed }).toEqual({ text: 'Hola\nx', removed: TIMES });
  });

  it('marks the links, each with the texts of its own address', () => {
    const links = Array.from({ length: TIMES / 5 }, (_, index) => ({ text: `n${index}`, href: `https://acme.example/${index}` }));
    const marks = quickly(() => linkMarksOf(links.map(({ text, href }) => `${text} <${href}>`).join(' '), links));
    expect(marks.map((mark) => mark.href)).toEqual(links.map((link) => link.href));
  });
});

describe('long runs of blanks', () => {
  const RUN = 200_000;
  const quickly = <T>(read: () => T): T => {
    const started = performance.now();
    const value = read();
    expect(performance.now() - started).toBeLessThan(1500);
    return value;
  };

  it.each([[' '], ['\t'], [' \t']])('finds the links before and after a run of %j, with the blanks before a link', (blank) => {
    const run = blank.repeat(RUN / blank.length);
    const text = `Web${run}x${run}<https://acme.example/a> y acme.example${run}<https://acme.example>`;
    expect(quickly(() => removeRepeatedLinks(text))).toEqual({ text: `Web${run}x${run}<https://acme.example/a> y acme.example`, links: 1, phones: 0 });
    const [mark, ...others] = quickly(() => linkMarksOf(text, [{ text: 'x', href: 'https://acme.example/a' }]));
    expect(others).toEqual([]);
    expect(mark).toMatchObject({ start: 3 + RUN, length: 1, hiddenStart: 4 + RUN, hiddenLength: RUN + '<https://acme.example/a>'.length });
  });

  it('finds the signature the HTML marks, and the closing block, after a run of them', () => {
    const run = '\u00a0'.repeat(RUN);
    const marked = `Hola${run}x\n-- \nJane Doe\nAcme`;
    expect(quickly(() => findSignature(marked, null, 'Jane Doe'))).toEqual({ start: marked.indexOf('-- '), source: 'html' });
    const closing = `Hola${run}x\n\nSaludos,\nJane Doe\njane@acme.example`;
    expect(quickly(() => heuristicSignatureStart(closing))).toBe(closing.indexOf('Jane Doe'));
  });

  it('gives up on the quote of a text the reply parser cannot read in time, and finds the ones of the next text', () => {
    expect(quickly(() => quoteStartOf(`Hola${'\n'.repeat(RUN)}x`))).toBeNull();
    const text = 'Listo, gracias.\n\nOn Mon, 12 Oct 2026, Support <support@help.example> wrote:\n\n> Hola';
    expect(quoteStartOf(text)).toBe(text.indexOf('On Mon'));
  });
});
