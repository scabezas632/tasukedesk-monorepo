import { parseMessageMarkdown } from '@tasuke/contracts/message-markdown';
import { describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { checkMarkdownBody, documentOf, imageMarkerLabelOf, inlineReferencesOf, literalMarkdownOf, plainTextOf, plainTextWithoutReferencesOf, searchTextOf, withoutAttachmentReferences, withoutImageMarkers } from '../message-body.js';

const FILE = '01900000-0000-7000-8000-00000000f001';

describe('a stored link (ADR-0087 §2)', () => {
  it.each(['https:///a', 'https://a.b/​', 'mailto:a'])('keeps being read: %j', (href) => {
    expect(plainTextOf(`[x](${href})`, 'MARKDOWN')).toBe(`x <${href.replace('mailto:', '')}>`);
  });

  it('with a whitespace in its address never was a body: the parser stopped it before the rule was shared', () => {
    expect(() => documentOf('[x](https://a.b/c d)')).toThrow('INVALID_LINK');
  });
});

describe('an inline image without alternative text (ADR-0087 §8)', () => {
  const body = `Mira ![](attachment:${FILE})`;

  it.each([
    ['empty', body],
    ['blank', `Mira ![  ](attachment:${FILE})`],
    ['nested in a list and a mark', `- **![](attachment:${FILE})**`],
  ])('is refused on write when its text is %s', (_case, written) => {
    expect(checkMarkdownBody(written, [FILE]).unwrapErr()).toBe('IMAGE_ALT_REQUIRED');
  });

  it('is accepted on write with a text', () => {
    expect(checkMarkdownBody(`![logo](attachment:${FILE})`, [FILE]).isOk()).toBe(true);
  });

  it('keeps being read when it is already stored', () => {
    expect(documentOf(body).blocks).toHaveLength(1);
    expect(plainTextOf(body, 'MARKDOWN')).toBe('Mira [image: ]');
    expect(searchTextOf(body, 'MARKDOWN')).toBe('Mira ');
    expect(inlineReferencesOf(body, 'MARKDOWN')).toEqual({ images: [FILE], files: [] });
  });
});

describe('a stored body without the references to its expired files (ADR-0072 §8)', () => {
  const GONE = '00000000-0000-7000-8000-0000000000f1';
  const KEPT = '00000000-0000-7000-8000-0000000000f2';
  const without = (markdown: string): string | null => withoutAttachmentReferences(markdown, new Set([GONE]));

  it.each([
    ['a file in a sentence', `Va [contrato-juan.pdf](attachment:${GONE}) firmado`, 'Va firmado'],
    ['an image, whose alt may hold the file name', `Mira ![contrato-juan](attachment:${GONE}) ahora`, 'Mira ahora'],
    ['a file alone in its paragraph', `Uno\n\n[contrato-juan.pdf](attachment:${GONE})\n\nDos`, 'Uno\n\nDos'],
    ['a file alone on a line', `Uno\n[contrato-juan.pdf](attachment:${GONE})\nDos`, 'Uno\nDos'],
    ['a file inside a mark', `Uno **[contrato-juan.pdf](attachment:${GONE})** dos`, 'Uno dos'],
    ['a file that started a line of what would read as a list', `[contrato-juan.pdf](attachment:${GONE}) - punto`, '\\- punto'],
    ['a file alone in a list item', `- uno\n- [contrato-juan.pdf](attachment:${GONE})`, '- uno'],
    ['a file alone in a quote', `Uno\n\n> [contrato-juan.pdf](attachment:${GONE})`, 'Uno'],
    ['a file alone in a heading', `# [contrato-juan.pdf](attachment:${GONE})\n\nUno`, 'Uno'],
    ['nothing but the file', `[contrato-juan.pdf](attachment:${GONE})`, ''],
    ['an id in another letter case', `Va [contrato-juan.pdf](attachment:${GONE.toUpperCase()}) firmado`, 'Va firmado'],
    ['the other files of the body, which stay', `[contrato-juan.pdf](attachment:${GONE}) y [otro.pdf](attachment:${KEPT})`, `y [otro.pdf](attachment:${KEPT})`],
  ])('takes out %s and leaves a body that parses', (_, markdown, expected) => {
    const rewritten = without(markdown) as string;

    expect(rewritten.trim()).toBe(expected);
    expect(rewritten).not.toContain('contrato-juan');
    expect(parseMessageMarkdown(rewritten).ok).toBe(true);
  });

  // CommonMark delimiters beside whitespace do not form a mark: a space a reference leaves at a mark's edge must not turn the mark into literal asterisks.
  it.each([
    ['a bold text ending in a file', `**Va [n.pdf](attachment:${GONE})**`, 'Va', 'strong'],
    ['a bold text starting with a file', `x **[n.pdf](attachment:${GONE}) va** y`, 'x va y', 'strong'],
    ['a bold text with a word right after it', `**[n.pdf](attachment:${GONE}) va**y`, 'vay', 'strong'],
    ['an emphasis ending in an image', `*Va ![n](attachment:${GONE})*`, 'Va', 'emphasis'],
    ['an underline ending in a file', `++Va [n.pdf](attachment:${GONE})++`, 'Va', 'underline'],
    ['a strike ending in a file', `~~Va [n.pdf](attachment:${GONE})~~`, 'Va', 'strike'],
    ['a mark inside a mark', `**a *b [n.pdf](attachment:${GONE})***`, 'a b', 'emphasis'],
    ['a mark in a list item', `- **[n.pdf](attachment:${GONE}) va**`, '- va', 'strong'],
    ['a mark in a quote', `> **Va [n.pdf](attachment:${GONE})**`, '> Va', 'strong'],
    ['a mark in a heading', `# **Va [n.pdf](attachment:${GONE})**`, 'Va', 'strong'],
    ['a mark starting with spaces enough for an indented line', `**[a](attachment:${GONE}) [b](attachment:${GONE}) [c](attachment:${GONE}) [d](attachment:${GONE}) va**`, 'va', 'strong'],
    ['a second line of a mark starting with those spaces', `**a\n[a](attachment:${GONE}) [b](attachment:${GONE}) [c](attachment:${GONE}) [d](attachment:${GONE}) b**`, 'a b', 'strong'],
    ['a mark ending in punctuation and a file, before more punctuation', `**a. [n.pdf](attachment:${GONE})**, y`, 'a. , y', 'strong'],
  ])('rewrites %s into a body that reparses to its mark and its words', (_, markdown, words, mark) => {
    const rewritten = without(markdown) as string;

    expect(plainTextOf(rewritten, 'MARKDOWN').replace(/\s+/g, ' ').trim()).toBe(words);
    expect(JSON.stringify(documentOf(rewritten))).toContain(`"type":"${mark}"`);
    expect(without(rewritten)).toBe(rewritten);
  });

  it('answers a body that names none of the files exactly as it is, however it was written', () => {
    const written = `Uno  \\*dos\\* [otro.pdf](attachment:${KEPT})`;
    expect(without(written)).toBe(written);
  });

  it('answers null for a body that does not parse: a broken store, no text to rewrite', () => {
    expect(without('<b>uno</b>')).toBeNull();
  });
});

describe('a PLAIN body without the markers of its expired files (ADR-0072 §8, ADR-0073 §1)', () => {
  const markerAt = (body: string, text: string, id: string) => ({ start: body.indexOf(text), length: text.length, attachmentId: id });
  const gone = (marker: { attachmentId: string }): boolean => marker.attachmentId === 'gone';
  const layoutOf = (body: string, markers: ReadonlyArray<{ start: number; length: number; attachmentId: string }>, offsets: { quoteStart?: number | null; signatureStart?: number | null } = {}) => ({ body, quoteStart: offsets.quoteStart ?? null, signatureStart: offsets.signatureStart ?? null, markers });

  it('takes out a marker alone on its line, the whole line, and moves the offsets after it', () => {
    const body = 'Hola\n[image: contrato.png]\nChau\n\nAna\n[image: logo.png]\n\nEl lunes:\n> x';
    const out = withoutImageMarkers(layoutOf(body, [markerAt(body, '[image: contrato.png]', 'gone'), markerAt(body, '[image: logo.png]', 'kept')], { signatureStart: body.indexOf('Ana'), quoteStart: body.indexOf('El lunes') }), gone);

    expect(out.body).toBe('Hola\nChau\n\nAna\n[image: logo.png]\n\nEl lunes:\n> x');
    expect(out.body.slice(out.signatureStart as number, (out.signatureStart as number) + 3)).toBe('Ana');
    expect(out.body.slice(out.quoteStart as number, (out.quoteStart as number) + 8)).toBe('El lunes');
    expect(out.markers).toEqual([{ ...markerAt(out.body, '[image: logo.png]', 'kept') }]);
  });

  it('takes out a marker inside a line with the space before it, and a line left with none of two', () => {
    const inside = 'Mira [image: contrato.png] ahora';
    expect(withoutImageMarkers(layoutOf(inside, [markerAt(inside, '[image: contrato.png]', 'gone')]), gone).body).toBe('Mira ahora');
    const both = 'Uno\n[image: a.png] [image: b.png]\nDos';
    expect(withoutImageMarkers(layoutOf(both, [markerAt(both, '[image: a.png]', 'gone'), markerAt(both, '[image: b.png]', 'gone')]), gone).body).toBe('Uno\nDos');
  });

  it('leaves no signature when the signature was nothing but the marker', () => {
    const body = 'Hola\n\n[image: firma.png]';
    const out = withoutImageMarkers(layoutOf(body, [markerAt(body, '[image: firma.png]', 'gone')], { signatureStart: body.indexOf('[image') }), gone);
    expect(out).toMatchObject({ signatureStart: null, markers: [] });
    expect(out.body.trim()).toBe('Hola');
    const quoted = 'Hola\n[image: firma.png]\nEl lunes:\n> x';
    expect(withoutImageMarkers(layoutOf(quoted, [markerAt(quoted, '[image: firma.png]', 'gone')], { signatureStart: 5, quoteStart: quoted.indexOf('El lunes') }), gone)).toMatchObject({ signatureStart: null, quoteStart: 5, body: 'Hola\nEl lunes:\n> x' });
  });

  it('leaves an empty body when the marker was all it held', () => {
    const body = '[image: contrato.png]';
    expect(withoutImageMarkers(layoutOf(body, [markerAt(body, body, 'gone')]), gone).body).toBe('');
  });

  // ADR-0108 §4: the link marks follow the text as the markers do, and one whose text or address a cut takes goes.
  it('moves the link marks after a cut, keeps those before it, and drops one the cut reaches', () => {
    const linkAt = (text: string, label: string, hidden: string, from = 0) => {
      const start = text.indexOf(label + hidden, from);
      return { start, length: label.length, hiddenStart: start + label.length, hiddenLength: hidden.length, href: 'https://x.example/' };
    };
    const body = 'Ver ayuda <https://x.example/>\n[image: a.png]\nLa guía <https://x.example/> y [image: a.png] <https://x.example/>';
    const before = linkAt(body, 'ayuda', ' <https://x.example/>');
    const after = linkAt(body, 'guía', ' <https://x.example/>');
    const reached = linkAt(body, '[image: a.png]', ' <https://x.example/>', body.indexOf('guía'));
    const out = withoutImageMarkers({ ...layoutOf(body, [markerAt(body, '[image: a.png]', 'gone')]), links: [before, after, reached] }, gone);

    expect(out.body).toBe('Ver ayuda <https://x.example/>\nLa guía <https://x.example/> y <https://x.example/>');
    expect(out.links).toEqual([before, linkAt(out.body, 'guía', ' <https://x.example/>')]);
  });

  it('answers the link marks as they were when nothing is cut, and none when it was given none', () => {
    const body = 'Ver ayuda <https://x.example/>';
    const link = { start: 4, length: 5, hiddenStart: 9, hiddenLength: 21, href: 'https://x.example/' };
    expect(withoutImageMarkers({ ...layoutOf(body, []), links: [link] }, gone).links).toEqual([link]);
    expect(withoutImageMarkers(layoutOf(`${body}\n[image: a.png]`, [markerAt(`${body}\n[image: a.png]`, '[image: a.png]', 'gone')]), gone)).not.toHaveProperty('links');
  });

  it('takes out a repeat of a removed marker, which the intake could not register, and any marker with one of the given names', () => {
    const body = '[image: a.png] uno [image: a.png]\nEl lunes:\n> [image: viejo.pdf]\n> [image: otro]';
    const out = withoutImageMarkers(layoutOf(body, [{ start: 0, length: 14, attachmentId: 'gone' }]), gone, new Set(['viejo.pdf']));
    expect(out.body).toBe(' uno\nEl lunes:\n> [image: otro]');
  });

  it('never takes out a marker registered to a file that stays, though it reads the same', () => {
    const body = '[image: a.png] y [image: a.png]';
    const out = withoutImageMarkers(layoutOf(body, [{ start: 0, length: 14, attachmentId: 'gone' }, { start: 17, length: 14, attachmentId: 'kept' }]), gone);
    expect(out.body).toBe(' y [image: a.png]');
    expect(out.markers).toEqual([{ start: 3, length: 14, attachmentId: 'kept' }]);
  });

  describe('a label with a closing bracket in it, which the marker text does not end at', () => {
    it.each([
      ['foto [1].png', 'Mira [image: foto [1].png] ya', 'Mira ya'],
      ['[juan] contrato.pdf', 'Mira [image: [juan] contrato.pdf] ya', 'Mira ya'],
    ])('takes out the whole marker of %s, by its registered offsets', (label, body, expected) => {
      const marker = markerAt(body, `[image: ${label}]`, 'gone');

      expect(imageMarkerLabelOf(body, marker)).toBe(label);
      expect(withoutImageMarkers(layoutOf(body, [marker]), gone).body).toBe(expected);
    });

    it('takes out a repeat and a quote of the registered label', () => {
      const body = '[image: foto [1].png] y [image: foto [1].png]\n> [image: foto [1].png]';
      expect(withoutImageMarkers(layoutOf(body, [{ start: 0, length: 21, attachmentId: 'gone' }]), gone).body).toBe(' y');
    });

    it('takes out a marker reading as the name of the expired file, which registered no offset', () => {
      expect(withoutImageMarkers(layoutOf('Sigo\n> [image: [juan] contrato.pdf]', []), gone, new Set(['[juan] contrato.pdf'])).body).toBe('Sigo');
    });

    it('prefers the longest label that reads there, leaving nothing of it', () => {
      expect(withoutImageMarkers(layoutOf('Sigo [image: foto [1].png]', []), gone, new Set(['foto [1', 'foto [1].png'])).body).toBe('Sigo');
    });

    it('moves the offsets by the whole marker', () => {
      const body = 'Hola\n[image: foto [1].png]\nAna\n\nEl lunes:\n> x';
      const out = withoutImageMarkers(layoutOf(body, [markerAt(body, '[image: foto [1].png]', 'gone')], { signatureStart: body.indexOf('Ana'), quoteStart: body.indexOf('El lunes') }), gone);
      expect(out).toMatchObject({ body: 'Hola\nAna\n\nEl lunes:\n> x', signatureStart: 5, quoteStart: 10 });
    });

    it('keeps a remote image\'s marker whole when nothing names it, with or without brackets in its text (ADR-0073 §1)', () => {
      const body = '[image: a.png] [image: logo [1].png] [image: remoto]';
      expect(withoutImageMarkers(layoutOf(body, [{ start: 0, length: 14, attachmentId: 'gone' }]), gone).body).toBe(' [image: logo [1].png] [image: remoto]');
    });

    it('keeps a marker with that label registered to a file that stays', () => {
      const body = '[image: foto [1].png] y [image: foto [1].png]';
      const out = withoutImageMarkers(layoutOf(body, [{ start: 0, length: 21, attachmentId: 'gone' }, { start: 24, length: 21, attachmentId: 'kept' }]), gone);
      expect(out.body).toBe(' y [image: foto [1].png]');
      expect(out.markers).toEqual([{ start: 3, length: 21, attachmentId: 'kept' }]);
    });
  });

  it('drops a stored offset that does not read as a marker, leaving the text: it says nothing of where a name is', () => {
    const body = 'Hola mundo';
    const out = withoutImageMarkers(layoutOf(body, [{ start: 0, length: 4, attachmentId: 'gone' }]), gone);
    expect(out).toMatchObject({ body, markers: [] });
  });

  describe('a leaving marker at its registered start, with a stored length that does not fit it', () => {
    it.each([
      ['too short', 'Mira [image: contrato.png] ya', 5, 7, 'Mira ya'],
      ['too long, ending inside the text', 'Mira [image: contrato.png] ya', 5, 23, 'Mira ya'],
      ['past the body', 'Mira [image: contrato.png]', 5, 400, 'Mira'],
      ['too short, on a label with a closing bracket', 'Mira [image: foto [1].png] ya', 5, 19, 'Mira ya'],
      ['too short, on a label opening with a bracket', 'Mira [image: [juan] contrato.pdf] ya', 5, 4, 'Mira ya'],
      ['too short, on a label with an open bracket it never closes', 'Mira [image: foto [1.png] ya', 5, 4, 'Mira ya'],
    ])('takes the name out of the body: %s', (_case, body, start, length, expected) => {
      expect(withoutImageMarkers(layoutOf(body, [{ start, length, attachmentId: 'gone' }]), gone)).toMatchObject({ body: expected, markers: [] });
    });

    it('reads the label of the marker, so its repeats and quotes leave with it', () => {
      const body = '[image: a.png] uno [image: a.png]\n> [image: a.png]';
      expect(imageMarkerLabelOf(body, { start: 0, length: 3 })).toBe('a.png');
      expect(withoutImageMarkers(layoutOf(body, [{ start: 0, length: 3, attachmentId: 'gone' }]), gone).body).toBe(' uno');
    });

    it('stops at the end of the marker, keeping the next one, whose text may say something', () => {
      const body = '[image: a.png] [image: remoto]';
      expect(withoutImageMarkers(layoutOf(body, [{ start: 0, length: 3, attachmentId: 'gone' }]), gone).body).toBe(' [image: remoto]');
    });

    it('never cuts what overlaps a marker registered to a file that stays', () => {
      const body = '[image: a [image: b.png]';
      const out = withoutImageMarkers(layoutOf(body, [{ start: 0, length: 3, attachmentId: 'gone' }, { start: 10, length: 14, attachmentId: 'kept' }]), gone);
      expect(out.body).toBe(body);
      expect(out.markers).toEqual([{ start: 10, length: 14, attachmentId: 'kept' }]);
    });

    it.each([
      ['no marker at the start', 'Hola [image: a.png]', 0, 4],
      ['a start inside the marker', 'Hola [image: a.png]', 7, 4],
      ['a marker that never closes on its line', '[image: sin cierre\nHola]', 0, 4],
      ['no space after the colon', '[image:a.png]', 0, 4],
    ])('keeps the text for an offset that points at none: %s', (_case, body, start, length) => {
      expect(imageMarkerLabelOf(body, { start, length })).toBeUndefined();
      expect(withoutImageMarkers(layoutOf(body, [{ start, length, attachmentId: 'gone' }]), gone)).toMatchObject({ body, markers: [] });
    });
  });

  it('answers a body without markers as it is', () => {
    expect(withoutImageMarkers(layoutOf('Hola', []), gone)).toEqual(layoutOf('Hola', []));
  });
});

describe('the plain text of a stored body without its files, for a copy on another ticket (ADR-0035 §5, ADR-0105 §4)', () => {
  const IMAGE = '00000000-0000-7000-8000-0000000000f1';
  const FILE = '00000000-0000-7000-8000-0000000000f2';

  it('drops every image and file with what it reads as, closes the gap they leave, and keeps the rest as plain text', () => {
    expect(plainTextWithoutReferencesOf(`Mira ![captura](attachment:${IMAGE}) y \\*esto\\*\n\n- [factura.pdf](attachment:${FILE})\n- dos`)).toBe('Mira y *esto*\n\n- dos');
  });

  it('fails loudly on a stored body that does not parse: a broken store', () => {
    expect(() => plainTextWithoutReferencesOf('[x](https://a.b/c d)')).toThrow('INVALID_LINK');
  });
});

describe('literal text with images in place, as markdown (ADR-0105 §4)', () => {
  const IMAGE = '00000000-0000-7000-8000-0000000000f1';
  const OTHER = '00000000-0000-7000-8000-0000000000f2';
  const text = (value: string) => ({ type: 'text' as const, value });
  const image = (attachmentId: string, alt: string) => ({ type: 'image' as const, attachmentId, alt });
  const reads = (markdown: string) => plainTextOf(markdown, 'MARKDOWN', { image: (alt) => `<${alt}>` });

  it('places each image where it stood, a line per line and a paragraph per empty line, and checks as a body being written', () => {
    const markdown = literalMarkdownOf([text('Hola, mira:\n\n'), image(IMAGE, 'captura.png'), text('\nY esta '), image(OTHER, 'otra'), text(' también.\n\n\n\nGracias')]);
    expect(markdown).toBe(`Hola, mira:\n\n![captura.png](attachment:${IMAGE})\nY esta ![otra](attachment:${OTHER}) también.\n\nGracias`);
    expect(expectOk(checkMarkdownBody(markdown, [IMAGE, OTHER])).references).toEqual({ images: [IMAGE, OTHER], files: [] });
  });

  it('keeps what the writer typed literal: marks, headings, lists, links, HTML and entities read back as the same text', () => {
    const typed = '# no title\n- no list\n1. no number\n**no bold** _no_ ~~no~~ `no code` [no](link) <b>no</b> &amp; | a | b |\n> no quote';
    const markdown = literalMarkdownOf([text(typed), image(IMAGE, 'a*b [c]')]);
    expect(reads(markdown)).toBe(`${typed}<a*b [c]>`);
    expect(expectOk(checkMarkdownBody(markdown, [IMAGE])).references.images).toEqual([IMAGE]);
  });

  // ADR-0108 §5: a link of an imported comment is a link of the subset, its text escaped like any other.
  it('writes a link part as a link whose text reads literally', () => {
    const markdown = literalMarkdownOf([text('Lee '), { type: 'link', value: 'a*b [c]', href: 'https://a.example/x' }, text(' y mira '), image(IMAGE, 'captura')]);
    expect(markdown).toBe(`Lee [a\\*b \\[c\\]](https://a.example/x) y mira ![captura](attachment:${IMAGE})`);
    expect(reads(markdown)).toBe('Lee a*b [c] <https://a.example/x> y mira <captura>');
    expect(expectOk(checkMarkdownBody(markdown, [IMAGE])).references.images).toEqual([IMAGE]);
  });

  it('keeps a `!` right before an image as text', () => {
    const markdown = literalMarkdownOf([text('¡Mira!'), image(IMAGE, 'captura')]);
    expect(reads(markdown)).toBe('¡Mira!<captura>');
    expect(expectOk(checkMarkdownBody(markdown, [IMAGE])).references.images).toEqual([IMAGE]);
  });

  it('closes the gap where two texts meet, to one space within a line and to none at its start', () => {
    expect(reads(literalMarkdownOf([text('ver '), text(' aquí')]))).toBe('ver aquí');
    expect(reads(literalMarkdownOf([text('ver'), text('aquí')]))).toBe('veraquí');
    expect(reads(literalMarkdownOf([text('Hola\n'), text('  Chao')]))).toBe('Hola\nChao');
    expect(reads(literalMarkdownOf([text('Hola\n\n'), text('\n\nChao')]))).toBe('Hola\n\nChao');
  });

  it('drops blank lines at either end and lines of blanks, and a body of images only is just them', () => {
    expect(literalMarkdownOf([text('\n \n'), image(IMAGE, 'a'), text('  \n \n')])).toBe(`![a](attachment:${IMAGE})`);
    expect(literalMarkdownOf([image(IMAGE, 'a'), image(OTHER, 'b')])).toBe(`![a](attachment:${IMAGE})![b](attachment:${OTHER})`);
    expect(literalMarkdownOf([])).toBe('');
  });
});
