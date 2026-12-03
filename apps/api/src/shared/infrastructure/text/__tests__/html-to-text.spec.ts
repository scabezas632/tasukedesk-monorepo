import { describe, expect, it } from 'vitest';
import { htmlAnchorsOf, htmlToEmailText, htmlToText, htmlToTextWithImages, IMAGE_PLACEHOLDER, linkMarksOf } from '../html-to-text.js';

describe('htmlToText (ADR-0048 §6)', () => {
  it('drops scripts, styles, images and hidden elements, and keeps a link as its text and URL', () => {
    const html =
      '<style>p{color:red}</style><script>alert(1)</script><p>Hello <a href="https://desk.example/x">there</a></p>' +
      '<img src="https://tracker.example/p.gif" alt="pixel"><div style="display:none">secret</div><p hidden>also hidden</p>';
    const text = htmlToText(html);
    expect(text).toBe('Hello there [https://desk.example/x]');
  });

  it('does not wrap long lines', () => {
    const line = 'word '.repeat(40).trim();
    expect(htmlToText(`<p>${line}</p>`)).toBe(line);
  });
});

// ADR-0105 §4: the same text, with the place of each image kept for the caller to fill.
describe('htmlToTextWithImages (ADR-0105 §4)', () => {
  const P = IMAGE_PLACEHOLDER;

  it('leaves a placeholder where each image stood and lists the images in that order, with their source and alternative text', () => {
    const html = '<p>Hello <img src="https://a.example/1.png" alt="first"> there</p><p><img src="https://a.example/2.png?name=x&amp;y=1"></p><p>Bye</p>';
    expect(htmlToTextWithImages(html)).toEqual({
      text: `Hello ${P} there\n\n${P}\n\nBye`,
      images: [
        { src: 'https://a.example/1.png', alt: 'first' },
        { src: 'https://a.example/2.png?name=x&y=1', alt: '' },
      ],
    });
  });

  it('still drops scripts, styles, hidden elements and pictures, with the images inside them, and keeps a link as its text and URL', () => {
    const html =
      '<style>p{color:red}</style><script>alert(1)</script><p>Hello <a href="https://desk.example/x">there</a></p>' +
      '<div style="display:none"><img src="https://tracker.example/p.gif">secret</div><picture><img src="https://a.example/p.png"></picture><p hidden>also hidden</p>';
    expect(htmlToTextWithImages(html)).toEqual({ text: 'Hello there [https://desk.example/x]', images: [] });
  });

  it('never takes a placeholder the HTML brings for an image, whether written as the character or as a reference to it', () => {
    expect(htmlToTextWithImages(`<p>a${P}b &#57344; &#xE000 c <img src="x.png"></p>`)).toEqual({ text: `ab c ${P}`, images: [{ src: 'x.png', alt: '' }] });
  });

  // No construct of html-to-text renders an image twice or drops it; what brings an extra placeholder is a reference the one-pass removal reassembles.
  it('lists no image, and leaves no placeholder in the text, when the placeholders it finds are not the images it listed', () => {
    expect(htmlToTextWithImages('<p>Hola&#5&#57344;7344; <img src="x.png" alt="logo">mundo</p>')).toEqual({ text: 'Hola mundo', images: [] });
  });

  it('does not wrap long lines', () => {
    const line = 'word '.repeat(40).trim();
    expect(htmlToTextWithImages(`<p>${line}<img src="x.png"></p>`).text).toBe(`${line}${P}`);
  });
});

// ADR-0108 §5: the links of an HTML and where their text and address stand in a text made from it.
describe('htmlAnchorsOf (ADR-0108 §5)', () => {
  it('lists the http/https links in document order with their visible text, whitespace collapsed, leaving out other schemes and links without text', () => {
    const html =
      '<p><a href=" https://a.example/1 ">uno\n  <b>dos</b></a> <a href="mailto:x@y.example">correo</a> <a href="#top">arriba</a>' +
      '<a href="https://a.example/2"><img src="https://cdn.example/i.png" alt="logo"></a> <a href="HTTP://A.example/3">tres<br>cuatro</a></p>';
    expect(htmlAnchorsOf(html)).toEqual([
      { text: 'uno dos', href: 'https://a.example/1' },
      { text: 'tres cuatro', href: 'HTTP://A.example/3' },
    ]);
  });
});

describe('linkMarksOf (ADR-0108 §5)', () => {
  const mark = (body: string, text: string, hidden: string, href: string) => {
    const start = body.indexOf(`${text}${hidden}`);
    return { start, length: text.length, hiddenStart: start + text.length, hiddenLength: hidden.length, href };
  };

  it('marks each link whose text ends right before its address, written as htmlToText writes it or between angle brackets', () => {
    const html = '<p>Lee <a href="https://a.example/guia">la guía</a> y <a href="https://b.example">esto</a>.</p>';
    const body = htmlToText(html);
    expect(body).toBe('Lee la guía [https://a.example/guia] y esto [https://b.example].');
    expect(linkMarksOf(body, htmlAnchorsOf(html))).toEqual([mark(body, 'la guía', ' [https://a.example/guia]', 'https://a.example/guia'), mark(body, 'esto', ' [https://b.example]', 'https://b.example')]);
    const angled = 'Lee la guía <https://a.example/guia>';
    expect(linkMarksOf(angled, htmlAnchorsOf(html))).toEqual([mark(angled, 'la guía', ' <https://a.example/guia>', 'https://a.example/guia')]);
  });

  it('marks a link whose text is its own address', () => {
    const html = '<a href="https://a.example/x">https://a.example/x</a>';
    const body = htmlToText(html);
    expect(body).toBe('https://a.example/x [https://a.example/x]');
    expect(linkMarksOf(body, htmlAnchorsOf(html))).toEqual([mark(body, 'https://a.example/x', ' [https://a.example/x]', 'https://a.example/x')]);
  });

  it('marks every place a link stands, each with its own text', () => {
    const html = '<p><a href="https://a.example">aquí</a></p><p><a href="https://a.example">aquí</a></p>';
    const body = htmlToText(html);
    expect(linkMarksOf(body, htmlAnchorsOf(html))).toEqual([
      { start: 0, length: 4, hiddenStart: 4, hiddenLength: 20, href: 'https://a.example' },
      { start: 26, length: 4, hiddenStart: 30, hiddenLength: 20, href: 'https://a.example' },
    ]);
  });

  it('leaves a link unmarked when the text does not agree: another address, another text, a text inside a word, two texts that both fit, or no address after it', () => {
    const anchors = htmlAnchorsOf('<a href="https://a.example">guía</a><a href="https://a.example">la guía</a><a href="https://b.example">lace</a>');
    expect(linkMarksOf('la guía [https://c.example]', anchors)).toEqual([]);
    expect(linkMarksOf('el manual [https://a.example]', anchors)).toEqual([]);
    expect(linkMarksOf('enlace [https://b.example]', anchors)).toEqual([]);
    expect(linkMarksOf('lee la guía [https://a.example]', anchors)).toEqual([]);
    expect(linkMarksOf('la guía', anchors)).toEqual([]);
  });

  it('never marks a mailto link, which htmlToText writes without its scheme', () => {
    const html = '<a href="mailto:x@y.example">correo</a>';
    expect(htmlToText(html)).toBe('correo [x@y.example]');
    expect(linkMarksOf(htmlToText(html), htmlAnchorsOf(html))).toEqual([]);
  });

  it('marks nothing without links', () => {
    expect(linkMarksOf('Hola [https://a.example]', [])).toEqual([]);
  });
});

const DATA_TABLE = '<table><tr><th>Código</th><th>Nombre</th></tr><tr><td>1001</td><td>Ana Pérez</td></tr></table>';

// ADR-0137 §3: the e-mail body path has its own conversion; the shared ones keep their output byte for byte.
describe('htmlToText keeps gluing table cells (ADR-0137 §3: the Zendesk import and the signature are out of scope)', () => {
  it('still writes the cells of a table one after the other', () => {
    expect(htmlToText(DATA_TABLE)).toBe('CódigoNombre1001Ana Pérez');
  });

  it('still lists an image of a table cell for the caller to place, as the import does', () => {
    expect(htmlToTextWithImages('<table><tr><td>a</td><td><img src="cid:x"></td></tr></table>')).toEqual({ text: `a${IMAGE_PLACEHOLDER}`, images: [{ src: 'cid:x', alt: '' }] });
  });
});

describe('htmlToEmailText (ADR-0137 §2, §3, §5)', () => {
  it('writes a data table in aligned columns, keeps the case of its header and marks where it stands', () => {
    const { text, tables } = htmlToEmailText(`<p>Antes</p>${DATA_TABLE}<p>Después</p>`);
    expect(text).toBe('Antes\n\nCódigo   Nombre\n1001     Ana Pérez\n\nDespués');
    expect(tables).toEqual([{ start: 'Antes\n\n'.length, length: 'Código   Nombre\n1001     Ana Pérez'.length }]);
    expect(text.slice(tables[0]?.start, (tables[0]?.start ?? 0) + (tables[0]?.length ?? 0))).toBe('Código   Nombre\n1001     Ana Pérez');
  });

  it('marks several tables in order, and the marks fit the text after the characters that stand for them are gone', () => {
    const { text, tables } = htmlToEmailText(`${DATA_TABLE}<p>x</p><table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>`);
    expect(tables.map((mark) => text.slice(mark.start, mark.start + mark.length))).toEqual(['Código   Nombre\n1001     Ana Pérez', 'a   b\nc   d']);
    expect(text).not.toMatch(/[\uE000-\uE002]/u);
  });

  it.each([
    ['one row', '<table><tr><td>a</td><td>b</td></tr></table>', 'a\nb'],
    ['one column', '<table><tr><td>a</td></tr><tr><td>b</td></tr></table>', 'a\nb'],
    ['a nested table', '<table><tr><td>a</td><td><table><tr><td>x</td></tr></table></td></tr><tr><td>c</td><td>d</td></tr></table>', 'a\nx\n\nc\nd'],
    ['an image in a cell', '<table><tr><td>a</td><td><img src="cid:logo"></td></tr><tr><td>c</td><td>d</td></tr></table>', 'a\n\nc\nd'],
    ['a caption', '<table><caption>Título</caption><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>', 'Título\na\nb\nc\nd'],
  ])('is no data table with %s: one cell per block, never glued', (_name, html, expected) => {
    expect(htmlToEmailText(html)).toEqual({ text: expected, tables: [] });
  });

  it('writes the cells of a layout table (a signature with a logo) one per block, in order', () => {
    const { text, tables } = htmlToEmailText('<table><tr><td><img src="cid:logo"></td><td>Jane Doe<br>Operaciones</td></tr></table>');
    expect(tables).toEqual([]);
    expect(text).toBe('Jane Doe\nOperaciones');
  });

  it('accepts links, line breaks, paragraphs and inline formatting in the cells', () => {
    const { tables } = htmlToEmailText('<table><tr><td><b>a</b></td><td><a href="https://x.example">x</a><br>y</td></tr><tr><td><p>c</p></td><td><span><i>d</i></span></td></tr></table>');
    expect(tables).toHaveLength(1);
  });

  it('drops no text: skipped elements stay skipped and the rest is as htmlToText writes it', () => {
    const html = '<style>p{color:red}</style><p>Hola <a href="https://x.example/a">aquí</a></p><div style="display:none">oculto</div><img src="https://t.example/p.gif">';
    expect(htmlToEmailText(html)).toEqual({ text: htmlToText(html), tables: [] });
  });

  it('places the images the caller names where they stood, and shifts the marks that follow', () => {
    const html = `<p>Hola <img src="cid:a" alt="Logo"> <img src="https://t.example/p.gif"></p>${DATA_TABLE}`;
    const { text, tables } = htmlToEmailText(html, (image) => (image.src.startsWith('cid:') ? `[image: ${image.alt}]` : ''));
    expect(text.startsWith('Hola [image: Logo]')).toBe(true);
    expect(tables.map((mark) => text.slice(mark.start, mark.start + mark.length))).toEqual(['Código   Nombre\n1001     Ana Pérez']);
  });

  it('ignores the characters that would stand for a table or an image when the HTML brings them itself', () => {
    const { text, tables } = htmlToEmailText(`<p>a\uE001b\uE002c&#57345;d&#xE002;e</p>${DATA_TABLE}`, () => 'IMG');
    expect(text.startsWith('abcde')).toBe(true);
    expect(tables).toHaveLength(1);
  });
});
