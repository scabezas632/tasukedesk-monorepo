import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  attachmentReferencesOf,
  escapeMarkdownText,
  isAllowedHref,
  mapAttachmentReferences,
  parseMessageMarkdown,
  textWithoutPanelRedirects,
  type MarkdownDocument,
  type MarkdownRejection,
  toEmailHtml,
  toMessageMarkdown,
  toPlainText,
  withoutPanelRedirects,
  writeRejectionOf,
} from '../message-markdown.js';

const ID_A = '0192a8f0-0000-7000-8000-00000000000a';
const ID_B = '0192a8f0-0000-7000-8000-00000000000b';

const parsed = (source: string): MarkdownDocument => {
  const result = parseMessageMarkdown(source);
  if (!result.ok) throw new Error(`expected ${JSON.stringify(source)} to parse, got ${result.reason}`);
  return result.document;
};

const rejectionOf = (source: string): MarkdownRejection | undefined => {
  const result = parseMessageMarkdown(source);
  return result.ok ? undefined : result.reason;
};

describe('the message markdown subset (ADR-0087 §2)', () => {
  describe('paragraphs and line breaks', () => {
    it('keeps a single line break inside a paragraph and splits paragraphs on a blank line', () => {
      expect(parsed('Hola\nqué tal\n\nChau')).toEqual({
        blocks: [
          { type: 'paragraph', children: [{ type: 'text', value: 'Hola' }, { type: 'break' }, { type: 'text', value: 'qué tal' }] },
          { type: 'paragraph', children: [{ type: 'text', value: 'Chau' }] },
        ],
      });
    });

    it('normalizes CRLF line endings and ignores blank lines around the body', () => {
      expect(parsed('\r\n\r\nHola\r\nchau\r\n\r\n')).toEqual(parsed('Hola\nchau'));
    });

    it('reads an empty body as an empty document', () => {
      expect(parsed('')).toEqual({ blocks: [] });
    });
  });

  describe('headings', () => {
    it.each([
      ['# Uno', 1],
      ['## Dos', 2],
      ['### Tres', 3],
    ])('reads %s as a heading of level %i', (source, level) => {
      expect(parsed(source).blocks).toEqual([{ type: 'heading', level, children: [{ type: 'text', value: source.replace(/^#+ /, '') }] }]);
    });

    it('refuses a fourth level', () => {
      expect(rejectionOf('#### Cuatro')).toBe('HEADING_TOO_DEEP');
    });

    it('refuses an empty heading', () => {
      expect(rejectionOf('##')).toBe('EMPTY_HEADING');
    });

    it('reads a hash without a space as text', () => {
      expect(parsed('#etiqueta').blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: '#etiqueta' }] }]);
    });
  });

  describe('emphasis', () => {
    it.each([
      ['**negrita**', 'strong'],
      ['*cursiva*', 'emphasis'],
      ['++subrayado++', 'underline'],
      ['~~tachado~~', 'strike'],
    ])('reads %s as %s', (source, type) => {
      expect(parsed(source).blocks).toEqual([{ type: 'paragraph', children: [{ type, children: [{ type: 'text', value: source.replace(/[*+~]/g, '') }] }] }]);
    });

    it('nests bold and italic written with three asterisks', () => {
      expect(parsed('***las dos***').blocks).toEqual([
        { type: 'paragraph', children: [{ type: 'strong', children: [{ type: 'emphasis', children: [{ type: 'text', value: 'las dos' }] }] }] },
      ]);
    });

    it.each([['2 * 3 * 4'], ['C++ y C++'], ['C++/C++'], ['a ~~ b'], ['**sin cerrar']])('keeps %s as literal text', (source) => {
      expect(parsed(source).blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: source }] }]);
    });

    it('treats underscores as literal text', () => {
      expect(parsed('snake_case y _no_ cursiva').blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: 'snake_case y _no_ cursiva' }] }]);
    });

    it('reads a backslash before punctuation as that punctuation', () => {
      expect(parsed('\\*no\\* \\# \\[x\\]').blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: '*no* # [x]' }] }]);
    });
  });

  describe('code', () => {
    it('reads an inline code span without interpreting what is inside', () => {
      expect(parsed('usa `**x**` así').blocks).toEqual([
        { type: 'paragraph', children: [{ type: 'text', value: 'usa ' }, { type: 'code', value: '**x**' }, { type: 'text', value: ' así' }] },
      ]);
    });

    it('reads a fenced code block with its language and its lines verbatim', () => {
      expect(parsed('```js\nconst a = **1**;\n<b>\n```').blocks).toEqual([{ type: 'codeBlock', language: 'js', value: 'const a = **1**;\n<b>' }]);
    });

    it('refuses a code block that never closes', () => {
      expect(rejectionOf('```\nabierto')).toBe('UNCLOSED_CODE_BLOCK');
    });
  });

  describe('lists', () => {
    it('reads a bullet list with a nested ordered list', () => {
      expect(parsed('- uno\n  1. a\n  2. b\n- dos').blocks).toEqual([
        {
          type: 'list',
          ordered: false,
          start: 1,
          items: [
            {
              children: [{ type: 'text', value: 'uno' }],
              list: {
                type: 'list',
                ordered: true,
                start: 1,
                items: [
                  { children: [{ type: 'text', value: 'a' }], list: null },
                  { children: [{ type: 'text', value: 'b' }], list: null },
                ],
              },
            },
            { children: [{ type: 'text', value: 'dos' }], list: null },
          ],
        },
      ]);
    });

    it('keeps the start number of an ordered list', () => {
      expect(parsed('3. tres\n4. cuatro').blocks[0]).toMatchObject({ type: 'list', ordered: true, start: 3 });
    });

    it('continues an item on an indented line as a line break', () => {
      expect(parsed('- uno\n  sigue').blocks[0]).toMatchObject({
        items: [{ children: [{ type: 'text', value: 'uno' }, { type: 'break' }, { type: 'text', value: 'sigue' }] }],
      });
    });

    it('refuses a third level of nesting', () => {
      expect(rejectionOf('- a\n  - b\n    - c')).toBe('LIST_TOO_DEEP');
    });

    it.each([['* item'], ['+ item'], ['1) item']])('refuses the list marker of %s', (source) => {
      expect(rejectionOf(source)).toBe('UNSUPPORTED_LIST_MARKER');
    });

    it('keeps one list across blank lines between its items', () => {
      expect(parsed('- a\n\n- b').blocks).toEqual([
        { type: 'list', ordered: false, start: 1, items: [{ children: [{ type: 'text', value: 'a' }], list: null }, { children: [{ type: 'text', value: 'b' }], list: null }] },
      ]);
    });

    it('starts a new list when the marker changes kind', () => {
      expect(parsed('- a\n1. b').blocks.map((block) => block.type === 'list' && block.ordered)).toEqual([false, true]);
    });

    it('ends the list at a heading and at a paragraph after a blank line', () => {
      expect(parsed('- a\n# b\n\n- c\n\nd').blocks.map((block) => block.type)).toEqual(['list', 'heading', 'list', 'paragraph']);
    });

    it('continues an item on an unindented line', () => {
      expect(parsed('- a\nb').blocks[0]).toMatchObject({ items: [{ children: [{ type: 'text', value: 'a' }, { type: 'break' }, { type: 'text', value: 'b' }] }] });
    });

    it('continues the nested item, as CommonMark does, on a line less indented than it', () => {
      expect(parsed('- a\n  - b\n  texto').blocks[0]).toMatchObject({
        items: [{ list: { items: [{ children: [{ type: 'text', value: 'b' }, { type: 'break' }, { type: 'text', value: 'texto' }] }] } }],
      });
    });

    it.each([
      ['- # título', 'UNSUPPORTED_LIST_CONTENT'],
      ['- a\n  > cita', 'UNSUPPORTED_LIST_CONTENT'],
      [' - a', 'UNEXPECTED_INDENTATION'],
      ['texto\n  - a', 'UNEXPECTED_INDENTATION'],
      ['- a\n - b', 'UNEXPECTED_INDENTATION'],
    ])('refuses %j (%s)', (source, reason) => {
      expect(rejectionOf(source)).toBe(reason);
    });

    it('names the line of what it refuses', () => {
      expect(parseMessageMarkdown('uno\n\ndos <b>')).toEqual({ ok: false, reason: 'HTML_NOT_ALLOWED', line: 3 });
    });
  });

  describe('quotes', () => {
    it('reads the quoted lines as blocks of their own', () => {
      expect(parsed('> **dijo**\n> algo\n>\n> - punto').blocks).toEqual([
        {
          type: 'quote',
          children: [
            { type: 'paragraph', children: [{ type: 'strong', children: [{ type: 'text', value: 'dijo' }] }, { type: 'break' }, { type: 'text', value: 'algo' }] },
            { type: 'list', ordered: false, start: 1, items: [{ children: [{ type: 'text', value: 'punto' }], list: null }] },
          ],
        },
      ]);
    });

    it('refuses a quote inside a quote', () => {
      expect(rejectionOf('> > doble')).toBe('QUOTE_TOO_DEEP');
    });
  });

  describe('links', () => {
    it.each([['https://ejemplo.cl/a?b=1'], ['mailto:ayuda@ejemplo.cl']])('reads a link to %s', (href) => {
      expect(parsed(`ver [la **guía**](${href})`).blocks).toEqual([
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'ver ' },
            { type: 'link', href, children: [{ type: 'text', value: 'la ' }, { type: 'strong', children: [{ type: 'text', value: 'guía' }] }] },
          ],
        },
      ]);
    });

    it.each([['http://ejemplo.cl'], ['javascript:alert(1)'], ['ftp://x'], ['/relativo'], ['data:text/html,x']])('refuses a link to %s', (href) => {
      expect(rejectionOf(`[x](${href})`)).toBe('LINK_SCHEME_NOT_ALLOWED');
    });

    it('refuses a link without visible text', () => {
      expect(rejectionOf('[](https://ejemplo.cl)')).toBe('LINK_TEXT_REQUIRED');
    });

    it('refuses a link with a title', () => {
      expect(rejectionOf('[x](https://ejemplo.cl "título")')).toBe('INVALID_LINK');
    });

    it('keeps brackets that are not a link as text', () => {
      expect(parsed('[nota] y [otra]').blocks).toEqual([{ type: 'paragraph', children: [{ type: 'text', value: '[nota] y [otra]' }] }]);
    });

    it('refuses a link reference definition', () => {
      expect(rejectionOf('[a]: https://ejemplo.cl')).toBe('LINK_DEFINITION_NOT_ALLOWED');
    });
  });

  describe('inline attachments', () => {
    it('reads an inline image of an attachment', () => {
      expect(parsed(`![logo de la empresa](attachment:${ID_A})`).blocks).toEqual([
        { type: 'paragraph', children: [{ type: 'image', attachmentId: ID_A, alt: 'logo de la empresa' }] },
      ]);
    });

    it('reads an inline file of an attachment by its name', () => {
      expect(parsed(`adjunto [factura.pdf](attachment:${ID_B})`).blocks).toEqual([
        { type: 'paragraph', children: [{ type: 'text', value: 'adjunto ' }, { type: 'file', attachmentId: ID_B, name: 'factura.pdf' }] },
      ]);
    });

    it('reads the attachment id in lower case', () => {
      expect(attachmentReferencesOf(parsed(`![x](attachment:${ID_A.toUpperCase()})`))).toEqual({ images: [ID_A], files: [] });
    });

    it.each([['https://ejemplo.cl/logo.png'], ['data:image/png;base64,AAAA'], ['attachment:no-es-un-id']])('refuses an image of %s', (src) => {
      expect(rejectionOf(`![x](${src})`)).toBe('IMAGE_SOURCE_NOT_ALLOWED');
    });

    it('refuses an image inside a link', () => {
      expect(rejectionOf(`[![x](attachment:${ID_A})](https://ejemplo.cl)`)).toBe('IMAGE_IN_LINK');
    });

    it('lists the images and files a body references, once each, in order', () => {
      const document = parsed(`![a](attachment:${ID_A}) [f](attachment:${ID_B})\n\n- ![otra vez](attachment:${ID_A})`);
      expect(attachmentReferencesOf(document)).toEqual({ images: [ID_A], files: [ID_B] });
    });

    it('rewrites the references to new attachment ids', () => {
      const document = mapAttachmentReferences(parsed(`![a](attachment:${ID_A}) y [f](attachment:${ID_B})`), (id) => (id === ID_A ? ID_B : ID_A));
      expect(attachmentReferencesOf(document)).toEqual({ images: [ID_B], files: [ID_A] });
    });
  });

  describe('what is outside the subset', () => {
    it.each([
      ['<b>negrita</b>', 'HTML_NOT_ALLOWED'],
      ['texto <span>x</span>', 'HTML_NOT_ALLOWED'],
      ['<https://ejemplo.cl>', 'HTML_NOT_ALLOWED'],
      ['<!-- comentario -->', 'HTML_NOT_ALLOWED'],
      ['hola&nbsp;mundo', 'HTML_ENTITY_NOT_ALLOWED'],
      ['&#169; 2026', 'HTML_ENTITY_NOT_ALLOWED'],
      ['| a | b |\n|---|---|\n| 1 | 2 |', 'TABLE_NOT_ALLOWED'],
      ['---', 'THEMATIC_BREAK_NOT_ALLOWED'],
      ['***', 'THEMATIC_BREAK_NOT_ALLOWED'],
      ['Título\n===', 'SETEXT_HEADING_NOT_ALLOWED'],
    ])('refuses %j (%s)', (source, reason) => {
      expect(rejectionOf(source)).toBe(reason);
    });

    it.each([['a < b'], ['1 > 0'], ['a & b'], ['AT&T']])('keeps %j as text', (source) => {
      expect(toPlainText(parsed(source))).toBe(source);
    });
  });
});

describe('the plain text derived from a body (ADR-0087 §7, §9)', () => {
  it('writes links as text and address, headings on their own lines and no emphasis marks', () => {
    const source = `## Pasos\n\nLee **la** [guía](https://ejemplo.cl/guia) o escribe a [ayuda@ejemplo.cl](mailto:ayuda@ejemplo.cl).\n\n- uno\n  1. a\n- ~~dos~~ ++tres++\n\n> cita\n\n\`\`\`\ncódigo **x**\n\`\`\``;
    expect(toPlainText(parsed(source))).toBe(
      'Pasos\n\nLee la guía <https://ejemplo.cl/guia> o escribe a ayuda@ejemplo.cl.\n\n- uno\n  1. a\n- dos tres\n\n> cita\n\ncódigo **x**',
    );
  });

  it('writes an inline image with its label and an inline file by its name', () => {
    const document = parsed(`![logo](attachment:${ID_A}) [factura.pdf](attachment:${ID_B})`);
    expect(toPlainText(document)).toBe('[image: logo] factura.pdf');
    expect(toPlainText(document, { image: (alt) => `[imagen: ${alt}]` })).toBe('[imagen: logo] factura.pdf');
  });

  it('writes the form the search indexes: the alt text of images, no link addresses', () => {
    const document = parsed(`**factura** ![recibo](attachment:${ID_A}) [aquí](https://ejemplo.cl)`);
    expect(toPlainText(document, { image: (alt) => alt, linkAddresses: false })).toBe('factura recibo aquí');
  });
});

describe('the email HTML of a body (ADR-0087 §7)', () => {
  it('writes headings two levels down, inline styles, and escapes every text', () => {
    const html = toEmailHtml(parsed('# Hola \\<x\\>\n\n**a** & *b* ++c++ ~~d~~ `e`'), { imageSource: () => undefined });
    expect(html).toContain('<h2');
    expect(html).toContain('Hola &lt;x&gt;');
    expect(html).toContain('<strong>a</strong> &amp; <em>b</em> <u>c</u> <s>d</s> <code');
    expect(html).not.toMatch(/<script|<x>|class=/);
  });

  it('points inline images at the source it is given and names inline files', () => {
    const html = toEmailHtml(parsed(`![lo"go](attachment:${ID_A}) [factura.pdf](attachment:${ID_B})`), { imageSource: (id) => `cid:${id}` });
    expect(html).toContain(`<img src="cid:${ID_A}" alt="lo&quot;go"`);
    expect(html).toContain('factura.pdf');
    expect(html).not.toContain(ID_B);
  });

  it('writes the label of an image it has no source for', () => {
    expect(toEmailHtml(parsed(`![logo](attachment:${ID_A})`), { imageSource: () => undefined })).toContain('[image: logo]');
  });

  it('writes links with their escaped address only', () => {
    expect(toEmailHtml(parsed('[a](https://ejemplo.cl/?a=1&b=2)'), { imageSource: () => undefined })).toContain('<a href="https://ejemplo.cl/?a=1&amp;b=2"');
  });

  it('writes lists, quotes and code blocks', () => {
    const html = toEmailHtml(parsed('1. a\n   - b\n\n> c\n\n```\n<d>\n```'), { imageSource: () => undefined });
    expect(html).toMatch(/<ol[^>]*><li[^>]*>a<ul[^>]*><li[^>]*>b<\/li><\/ul><\/li><\/ol>/);
    expect(html).toMatch(/<blockquote[^>]*><p[^>]*>c<\/p><\/blockquote>/);
    expect(html).toMatch(/<pre[^>]*>&lt;d&gt;<\/pre>/);
  });
});

describe('writing a document back as markdown', () => {
  it.each([
    ['# Título\n\n**negrita** *cursiva* ++sub++ ~~tach~~ `código`'],
    ['***las dos***'],
    ['- uno\n  1. a\n  2. b\n- dos\n  sigue'],
    ['3. tres\n4. cuatro'],
    ['> cita\n> línea\n>\n> - punto'],
    [`![logo](attachment:${ID_A}) [factura.pdf](attachment:${ID_B}) [guía](https://ejemplo.cl/a_b)`],
    ['```ts\nconst a = `x`;\n```'],
    ['\\*literal\\* 1 < 2 y a & b'],
  ])('round-trips %j', (source) => {
    const document = parsed(source);
    expect(parsed(toMessageMarkdown(document))).toEqual(document);
  });

  it('escapes text that would otherwise read as markup', () => {
    const document: MarkdownDocument = {
      blocks: [{ type: 'paragraph', children: [{ type: 'text', value: '# - 1. *a* [b](c) <d> &nbsp; ++e++ ~~f~~ `g` \\' }] }],
    };
    expect(parsed(toMessageMarkdown(document))).toEqual(document);
  });

  it.each([
    ['bold whose last word is italic', [{ type: 'strong', children: [{ type: 'text', value: 'a ' }, { type: 'emphasis', children: [{ type: 'text', value: 'b' }] }] }]],
    ['bold whose first word is italic', [{ type: 'strong', children: [{ type: 'emphasis', children: [{ type: 'text', value: 'a' }] }, { type: 'text', value: ' b' }] }]],
    ['bold ending in an italic word with no space between (`**a*b***`)', [{ type: 'strong', children: [{ type: 'text', value: 'a' }, { type: 'emphasis', children: [{ type: 'text', value: 'b' }] }] }]],
    ['italic inside a word of bold', [{ type: 'strong', children: [{ type: 'text', value: 'a' }, { type: 'emphasis', children: [{ type: 'text', value: 'b' }] }, { type: 'text', value: 'c' }] }]],
  ] as const)('round-trips %s', (_, children) => {
    const document = { blocks: [{ type: 'paragraph', children }] } as unknown as MarkdownDocument;
    expect(parsed(toMessageMarkdown(document))).toEqual(document);
  });

  it.each([
    ['ends in punctuation before a letter', [{ type: 'strong', children: [{ type: 'text', value: 'a.' }] }, { type: 'text', value: 'b' }], 'a.b'],
    ['starts with punctuation after a letter', [{ type: 'text', value: 'a' }, { type: 'emphasis', children: [{ type: 'text', value: '¡b' }] }], 'a¡b'],
  ] as const)('keeps the words and their marks when emphasis %s', (_, children, text) => {
    const back = parsed(toMessageMarkdown({ blocks: [{ type: 'paragraph', children }] } as unknown as MarkdownDocument));
    expect(toPlainText(back)).toBe(text);
    expect(JSON.stringify(back)).toMatch(/"type":"(strong|emphasis)"/);
  });

  it('moves the spaces at the edges of emphasis outside its marks', () => {
    const document: MarkdownDocument = {
      blocks: [{ type: 'paragraph', children: [{ type: 'text', value: 'a' }, { type: 'strong', children: [{ type: 'text', value: ' b ' }] }, { type: 'text', value: 'c' }] }],
    };
    expect(toMessageMarkdown(document)).toBe('a **b** c');
  });

  it('encodes the parentheses and spaces of a link address', () => {
    const document: MarkdownDocument = {
      blocks: [{ type: 'paragraph', children: [{ type: 'link', href: 'https://es.wikipedia.org/wiki/A_(b)', children: [{ type: 'text', value: 'wiki' }] }] }],
    };
    expect(toMessageMarkdown(document)).toBe('[wiki](https://es.wikipedia.org/wiki/A_%28b%29)');
  });

  it.each([
    ['a link', [{ type: 'text', value: 'Hola!' }, { type: 'link', href: 'https://a.b', children: [{ type: 'text', value: 'x' }] }]],
    ['a file', [{ type: 'text', value: 'Mira!' }, { type: 'file', attachmentId: ID_A, name: 'a.pdf' }]],
    ['a link after a mark that hands it its punctuation', [{ type: 'strong', children: [{ type: 'text', value: 'Hola!' }] }, { type: 'link', href: 'https://a.b', children: [{ type: 'text', value: 'x' }] }]],
  ] as const)('does not read text ending in an exclamation mark before %s as an image', (_case, children) => {
    const document = { blocks: [{ type: 'paragraph', children }] } as unknown as MarkdownDocument;
    const back = parsed(toMessageMarkdown(document));
    expect(toPlainText(back, { linkAddresses: false })).toBe(toPlainText(document, { linkAddresses: false }));
    expect(attachmentReferencesOf(back)).toEqual(attachmentReferencesOf(document));
    expect(JSON.stringify(back)).not.toContain('"type":"image"');
  });

  it('keeps an exclamation mark elsewhere unescaped, so the markdown stays readable', () => {
    const document: MarkdownDocument = { blocks: [{ type: 'paragraph', children: [{ type: 'text', value: '¡Hola! Qué tal!' }] }] };
    expect(toMessageMarkdown(document)).toBe('¡Hola! Qué tal!');
  });

  it('writes a code block whose text holds a fence with a longer fence', () => {
    const document: MarkdownDocument = { blocks: [{ type: 'codeBlock', language: '', value: '```\nx' }] };
    expect(parsed(toMessageMarkdown(document))).toEqual(document);
  });
});

describe('escaping literal text (ADR-0087 §1 migration, §5 smart fields)', () => {
  it.each([
    ['**Juan** [admin](https://x.cl)'],
    ['# no es título'],
    ['- no es lista\n1. tampoco\n> ni cita'],
    ['---'],
    ['<b>no</b> &amp; | a | b |'],
    ['```\nno es código'],
    ['    sangría\n\tcon tabulador'],
    ['Saludos,\nEl equipo de ~~soporte~~ ++ventas++ \\ fin'],
  ])('keeps %j literal', (text) => {
    const document = parsed(escapeMarkdownText(text));
    expect(toPlainText(document)).toBe(text.replace(/^ {4}/gm, ' '.repeat(4)).replace(/^\t/gm, ' '.repeat(4)));
    expect(JSON.stringify(document)).not.toMatch(/"type":"(strong|link|heading|list|quote|codeBlock|underline|strike)"/);
  });
});

describe('escaping a literal value that a template continues', () => {
  it('reads a value ending in an exclamation mark as text when a link follows it', () => {
    const document = parsed(`${escapeMarkdownText('Ada!')}[x](https://a.b)`);
    expect(toPlainText(document, { linkAddresses: false })).toBe('Ada!x');
  });
});

describe('an inline image without alternative text (ADR-0087 §8)', () => {
  it('still parses, because stored bodies are read with this parser', () => {
    expect(parsed(`![](attachment:${ID_A})`)).toEqual({ blocks: [{ type: 'paragraph', children: [{ type: 'image', attachmentId: ID_A, alt: '' }] }] });
  });

  it.each([
    [`![](attachment:${ID_A})`, 'IMAGE_ALT_REQUIRED'],
    [`> - ++![ ](attachment:${ID_A})++`, 'IMAGE_ALT_REQUIRED'],
    [`![logo](attachment:${ID_A})`, undefined],
    ['[x](https://a.b) sin imagen', undefined],
  ])('is what writing %j is refused for', (source, reason) => {
    expect(writeRejectionOf(parsed(source))).toBe(reason);
  });
});

describe('where a link may go (ADR-0087 §2)', () => {
  it.each(['https://a.b', 'HTTPS://a.b/c?d=e', 'mailto:ana@a.b'])('allows %s', (href) => {
    expect(isAllowedHref(href)).toBe(true);
  });

  it.each(['http://a.b', 'javascript:alert(1)', 'data:text/html,x', '/relativa', 'https://', ' https://a.b', 'https://a.b/c d', 'https://a.b\n', 'mailto:a b@c.d', 'mailto:a<b@c.d', ''])('refuses %j', (href) => {
    expect(isAllowedHref(href)).toBe(false);
  });
});

describe('a stored link and the rule of where a link may go (ADR-0087 §2)', () => {
  it('stops every whitespace of a destination at the scanner, so the whitespace rule of the predicate makes no stored body unreadable', () => {
    for (let code = 0; code <= 0xffff; code += 1) {
      const char = String.fromCharCode(code);
      if (!/\s/.test(char)) continue;
      for (const href of [`https://a.b/c${char}d`, `mailto:a${char}b@c.d`]) {
        expect(isAllowedHref(href), href).toBe(false);
        expect(rejectionOf(`[x](${href})`), href).toBe('INVALID_LINK');
      }
    }
  });

  it.each(['https:///a', 'https://a.b/​', 'https://a.b/\u0085', 'https://a@b.c', 'HTTPS://a.b', 'mailto:a', 'MAILTO:a@b.c?subject=x', 'mailto:@'])('reads a stored link to %j, and panel and widget still draw it as a link', (href) => {
    const parsed = parseMessageMarkdown(`[x](${href})`);
    expect(parsed.ok).toBe(true);
    expect(isAllowedHref(href)).toBe(true);
  });

  it.each(['https://', 'https://?a', 'https://#a', 'https://:80', 'mailto:'])('refuses a link to %j, as it did before the predicate was shared', (href) => {
    expect(rejectionOf(`[x](${href})`)).toBe('LINK_SCHEME_NOT_ALLOWED');
    expect(isAllowedHref(href)).toBe(false);
  });
});

describe('a link of the panel\'s redirect page in what reaches the customer (ADR-0108 §8)', () => {
  const PANEL = 'https://desk.example.com';
  const TARGET = 'https://calendar.example.com/appointments/AcZ-1?x=1&y=2';
  const viaPanel = (address: string, origin = PANEL): string => `${origin}/redirect?url=${encodeURIComponent(address)}`;
  const unwrapped = (source: string, panel = PANEL): string => toMessageMarkdown(withoutPanelRedirects(parsed(source), panel));
  /** The markdown the writer makes of a source (it escapes the `&` of a text, for one). */
  const written = (source: string): string => toMessageMarkdown(parsed(source));

  it('points a link copied from the panel at the address the redirect page leads to', () => {
    expect(unwrapped(`Agenda [Eduardo Vallejos](${viaPanel(TARGET)})`)).toBe(`Agenda [Eduardo Vallejos](${TARGET})`);
  });

  it('also rewrites the address when it is the words of the link, as the editor links a pasted address', () => {
    const href = viaPanel(TARGET);
    expect(unwrapped(`[${href}](${href})`)).toBe(written(`[${TARGET}](${TARGET})`));
  });

  it('rewrites the address written as words, inside formatting, in lists and in quotes', () => {
    const href = viaPanel(TARGET);
    expect(unwrapped(`Ver **${href}**\n\n- ${href}\n\n> ${href}`)).toBe(written(`Ver **${TARGET}**\n\n- ${TARGET}\n\n> ${TARGET}`));
  });

  it('keeps the words of a link whose address is not one a message may link (http), without the link', () => {
    expect(unwrapped(`Ver [la página](${viaPanel('http://plain.example.com/a')}) hoy`)).toBe('Ver la página hoy');
  });

  it('reads the panel origin in any case and with a trailing slash', () => {
    expect(unwrapped(`[a](https://DESK.example.com/redirect?url=${encodeURIComponent(TARGET)})`, 'https://desk.example.com/')).toBe(`[a](${TARGET})`);
  });

  it('unwraps a redirect of a redirect down to the address it finally leads to', () => {
    expect(unwrapped(`[a](${viaPanel(viaPanel(TARGET))})`)).toBe(`[a](${TARGET})`);
  });

  it.each([
    ['the redirect page of another site', `https://other.example.com/redirect?url=${encodeURIComponent(TARGET)}`],
    ['another page of the panel', 'https://desk.example.com/inbox/123?product=9'],
    ['a redirect with another parameter', `${viaPanel(TARGET)}&utm=1`],
    ['a redirect with two addresses', `${viaPanel(TARGET)}&url=${encodeURIComponent(TARGET)}`],
    ['a redirect with a fragment', `${viaPanel(TARGET)}#top`],
    ['a redirect whose address is not a web address', viaPanel('mailto:ana@example.com')],
  ])('leaves %s as it is', (_, href) => {
    expect(unwrapped(`[a](${href})`)).toBe(`[a](${href})`);
  });

  it('leaves code as it is: it is literal', () => {
    const href = viaPanel(TARGET);
    expect(unwrapped(`\`${href}\``)).toBe(`\`${href}\``);
  });

  it('rewrites the addresses of a plain text and leaves the rest of it as it is', () => {
    expect(textWithoutPanelRedirects(`Agenda: ${viaPanel(TARGET)}.\nOtra: https://example.com/redirect?url=x`, PANEL)).toBe(`Agenda: ${TARGET}.\nOtra: https://example.com/redirect?url=x`);
  });

  it('changes nothing for a panel origin that is not an address', () => {
    const source = `[a](${viaPanel(TARGET)})`;
    expect(unwrapped(source, 'no es una dirección')).toBe(source);
    expect(textWithoutPanelRedirects(viaPanel(TARGET), '')).toBe(viaPanel(TARGET));
  });
});

describe('the module', () => {
  it('imports nothing, so the API kernel and the SDK can carry it as is', () => {
    const source = readFileSync(new URL('../message-markdown.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
  });
});
