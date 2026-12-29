import { describe, expect, it } from 'vitest';
import {
  type ArticleBlock,
  type ArticleDocument,
  articleImagesOf,
  articleVideosOf,
  articleWriteRejectionOf,
  MAX_ARTICLE_TABLE_COLUMNS,
  parseArticleMarkdown,
  toArticleMarkdown,
  toArticlePlainText,
} from '../article-markdown.js';
import { parseMessageMarkdown } from '../message-markdown.js';

const IMAGE = '0192a8f0-0000-7000-8000-00000000000a';
const VIDEO = '0192a8f0-0000-7000-8000-00000000000b';

const parsed = (source: string): ArticleDocument => {
  const result = parseArticleMarkdown(source);
  if (!result.ok) throw new Error(`expected ${JSON.stringify(source)} to parse, got ${result.reason}`);
  return result.document;
};
const refusal = (source: string): string => {
  const result = parseArticleMarkdown(source);
  return result.ok ? 'accepted' : `${result.reason} ${String(result.line)}`;
};
const text = (value: string) => ({ type: 'text', value }) as const;
const paragraph = (value: string): ArticleBlock => ({ type: 'paragraph', children: [text(value)] });

describe('the markdown of an article (ADR-0170 §1)', () => {
  it('reads everything a message may hold as a message does', () => {
    const source = '# Título\n\nUno **dos** [tres](https://example.test)\nseguido\n\n- a\n  - b\n\n> cita\n\n```sql\n| a | b |\n| - | - |\n> [!NOTE]\n```\n\nfin';
    const message = parseMessageMarkdown(source);
    expect(parseArticleMarkdown(source)).toEqual(message);
    expect(toArticleMarkdown(parsed(source))).toBe(source);
  });

  it('says the line of what it refuses, in the whole text and not in its piece', () => {
    expect(refusal('uno\n\n| a |\n| - |\n\n---')).toBe('THEMATIC_BREAK_NOT_ALLOWED 6');
    expect(refusal('uno\n\n> [!TIP]\n> dos\n> <b>')).toBe('HTML_NOT_ALLOWED 4');
    expect(refusal('uno\n\n```\nsin cerrar')).toBe('UNCLOSED_CODE_BLOCK 3');
  });

  describe('tables', () => {
    const source = 'Antes\n\n| Plan | Precio |\n| --- | --- |\n| **Base** | 10 \\| 20 |\n|  | - |\n\nDespués';

    it('reads a header and its rows, with inline text in each cell', () => {
      expect(parsed(source).blocks).toEqual([
        paragraph('Antes'),
        { type: 'table', header: [[text('Plan')], [text('Precio')]], rows: [[[{ type: 'strong', children: [text('Base')] }], [text('10 | 20')]], [[], [text('-')]]] },
        paragraph('Después'),
      ]);
    });

    it('writes it back the same', () => {
      expect(toArticleMarkdown(parsed(source))).toBe(source);
    });

    it('ends at the first line that is not a row, and starts right after a paragraph', () => {
      expect(parsed('Antes\n| a |\n|---|\n| b |\nDespués').blocks.map((block) => block.type)).toEqual(['paragraph', 'table', 'paragraph']);
      expect(parsed('| a |\n| - |').blocks).toEqual([{ type: 'table', header: [[text('a')]], rows: [] }]);
    });

    it.each([
      ['a row of another length', '| a | b |\n| - | - |\n| c |', 'TABLE_ROW_LENGTH 3'],
      ['a header of another length', '| a | b |\n| - |', 'TABLE_ROW_LENGTH 1'],
      ['aligned columns', '| a |\n| :-: |', 'TABLE_ALIGNMENT_NOT_ALLOWED 2'],
      ['more columns than fit', `|${' a |'.repeat(MAX_ARTICLE_TABLE_COLUMNS + 1)}\n|${' - |'.repeat(MAX_ARTICLE_TABLE_COLUMNS + 1)}`, 'TABLE_TOO_WIDE 1'],
      ['rows without their edge', 'a | b\n--- | ---', 'TABLE_NOT_ALLOWED 2'],
      ['a table inside a quote', '> | a |\n> | - |', 'TABLE_NOT_ALLOWED 2'],
      ['a table inside a callout', '> [!NOTE]\n> | a |\n> | - |', 'TABLE_NOT_ALLOWED 3'],
      ['HTML in a cell', '| a |\n| - |\n| <br> |', 'HTML_NOT_ALLOWED 3'],
    ])('refuses %s', (_, source, reason) => {
      expect(refusal(source)).toBe(reason);
    });

    it('keeps any text of a cell, bars and backslashes included, and writes a line break as a space', () => {
      const cells = ['a|b', '\\', '\\|', 'C:\\dir\\|x', '`', '# no', '- no', '1. no', '> no', '*x*', 'a  b'];
      const table = { type: 'table', header: cells.map((value) => [text(value)]), rows: [cells.map((value) => [{ type: 'code', value: value.replace(/^`$/, 'x`y') } as const])] } as const;
      const document: ArticleDocument = { blocks: [{ ...table, header: table.header.slice(0, 6), rows: [table.rows[0]?.slice(0, 6) ?? []] }, { ...table, header: table.header.slice(6), rows: [table.rows[0]?.slice(6) ?? []] }] };
      expect(parsed(toArticleMarkdown(document))).toEqual(document);
      const link: ArticleDocument = { blocks: [{ type: 'table', header: [[{ type: 'link', href: 'https://example.test/a|b', children: [text('x|y')] }]], rows: [] }] };
      expect(toArticleMarkdown(parsed(toArticleMarkdown(link)))).toBe('| [x\\|y](https://example.test/a%7Cb) |\n| --- |');
      const broken: ArticleDocument = { blocks: [{ type: 'table', header: [[text('a'), { type: 'break' }, text('b')]], rows: [] }] };
      expect(toArticleMarkdown(broken)).toBe('| a b |\n| --- |');
    });
  });

  describe('callouts', () => {
    const source = 'Antes\n\n> [!WARNING]\n> Guarda **antes** de salir.\n>\n> - uno\n> - dos\n\nDespués';

    it('reads the kind and the text of a callout, and writes it back the same', () => {
      expect(parsed(source).blocks[1]).toEqual({
        type: 'callout',
        kind: 'WARNING',
        children: [
          { type: 'paragraph', children: [text('Guarda '), { type: 'strong', children: [text('antes')] }, text(' de salir.')] },
          { type: 'list', ordered: false, start: 1, items: [{ children: [text('uno')], list: null }, { children: [text('dos')], list: null }] },
        ],
      });
      expect(toArticleMarkdown(parsed(source))).toBe(source);
    });

    it('reads a quote as a quote, also when its text looks like a callout', () => {
      const quote: ArticleDocument = { blocks: [{ type: 'quote', children: [{ type: 'paragraph', children: [text('[!NOTE]')] }] }] };
      expect(parsed(toArticleMarkdown(quote))).toEqual(quote);
      expect(parsed('> uno\n> [!NOTE]').blocks[0]?.type).toBe('quote');
    });

    it.each([
      ['a kind that does not exist', '> [!DANGER]\n> x', 'UNKNOWN_CALLOUT 1'],
      ['a callout without text', 'x\n\n> [!NOTE]\n>', 'EMPTY_CALLOUT 3'],
      ['a quote inside a callout', '> [!NOTE]\n> a\n>\n> > b', 'QUOTE_TOO_DEEP 1'],
    ])('refuses %s', (_, source, reason) => {
      expect(refusal(source)).toBe(reason);
    });
  });

  describe('videos', () => {
    const source = `Antes\n\n![Emitir una factura](video:${VIDEO})\n\nDespués`;

    it('reads a video as a block of its own, with its title, and writes it back the same', () => {
      expect(parsed(source).blocks).toEqual([paragraph('Antes'), { type: 'video', videoId: VIDEO, title: 'Emitir una factura' }, paragraph('Después')]);
      expect(toArticleMarkdown(parsed(source))).toBe(source);
      expect(parsed(`Antes\n![x](video:${VIDEO.toUpperCase()})  \nDespués`).blocks).toEqual([paragraph('Antes'), { type: 'video', videoId: VIDEO, title: 'x' }, paragraph('Después')]);
    });

    it.each(['a [b] c', '*uno* y _dos_', 'C:\\dir\\', '`x` | y', '¿Cómo? 100 %', '](video:x)', '# no', '!'])('keeps the title «%s» as it is', (title) => {
      const document: ArticleDocument = { blocks: [{ type: 'video', videoId: VIDEO, title }] };
      expect(parsed(toArticleMarkdown(document))).toEqual(document);
    });

    it.each([
      ['a video in a paragraph', `Mira ![x](video:${VIDEO})`, 'IMAGE_SOURCE_NOT_ALLOWED 1'],
      ['two videos on a line', `![x](video:${VIDEO}) ![y](video:${VIDEO})`, 'IMAGE_SOURCE_NOT_ALLOWED 1'],
      ['a video in a list', `- a\n- ![x](video:${VIDEO})`, 'IMAGE_SOURCE_NOT_ALLOWED 2'],
      ['a video in a quote', `> ![x](video:${VIDEO})`, 'IMAGE_SOURCE_NOT_ALLOWED 1'],
      ['a video in a callout', `> [!NOTE]\n> ![x](video:${VIDEO})`, 'IMAGE_SOURCE_NOT_ALLOWED 2'],
      ['a video in a cell', `| ![x](video:${VIDEO}) |\n| - |`, 'IMAGE_SOURCE_NOT_ALLOWED 1'],
      ['the address of a video instead of its id', '![x](video:https://example.test/a.mp4)', 'IMAGE_SOURCE_NOT_ALLOWED 1'],
      ['a video written as a link', `[x](video:${VIDEO})`, 'LINK_SCHEME_NOT_ALLOWED 1'],
    ])('refuses %s', (_, source, reason) => {
      expect(refusal(source)).toBe(reason);
    });

    it('leaves what looks like a video in a code block as its text', () => {
      const code = `\`\`\`\n![x](video:${VIDEO})\n\`\`\``;
      expect(parsed(code).blocks.map((block) => block.type)).toEqual(['codeBlock']);
      expect(articleVideosOf(parsed(code))).toEqual([]);
    });

    it('finds the videos of a text, each once, apart from its images', () => {
      const document = parsed(`${source}\n\n![otra vez](video:${VIDEO})\n\n![x](attachment:${IMAGE})`);
      expect(articleVideosOf(document)).toEqual([VIDEO]);
      expect(articleImagesOf(document)).toEqual([IMAGE]);
      expect(articleVideosOf(parsed('sin video'))).toEqual([]);
    });

    it('refuses to write a video without a title', () => {
      expect(articleWriteRejectionOf(parsed(`![ ](video:${VIDEO})`))).toBe('VIDEO_TITLE_REQUIRED');
      expect(articleWriteRejectionOf(parsed(source))).toBeUndefined();
    });

    it('gives the title of a video to the search', () => {
      expect(toArticlePlainText(parsed(source))).toBe('Antes\n\nEmitir una factura\n\nDespués');
    });
  });

  it('tells two blocks apart that would read as one', () => {
    const document: ArticleDocument = {
      blocks: [
        { type: 'callout', kind: 'NOTE', children: [{ type: 'paragraph', children: [text('a')] }] },
        { type: 'callout', kind: 'TIP', children: [{ type: 'paragraph', children: [text('b')] }] },
        { type: 'table', header: [[text('a')]], rows: [] },
        { type: 'table', header: [[text('b')]], rows: [] },
        { type: 'quote', children: [{ type: 'paragraph', children: [text('c')] }] },
        { type: 'video', videoId: VIDEO, title: 'd' },
        { type: 'video', videoId: IMAGE, title: 'e' },
      ],
    };
    expect(parsed(toArticleMarkdown(document))).toEqual(document);
  });

  it('finds the images wherever they are, each once', () => {
    const image = `![x](attachment:${IMAGE})`;
    expect(articleImagesOf(parsed(`${image}\n\n| ${image} |\n| - |`))).toEqual([IMAGE]);
    expect(articleImagesOf(parsed(`| a |\n| - |\n| ${image} |`))).toEqual([IMAGE]);
    expect(articleImagesOf(parsed(`> [!TIP]\n> ${image}`))).toEqual([IMAGE]);
    expect(articleImagesOf(parsed('sin imagen'))).toEqual([]);
  });

  it('refuses to write an image without words anywhere, and a file', () => {
    expect(articleWriteRejectionOf(parsed(`| ![](attachment:${IMAGE}) |\n| - |`))).toBe('IMAGE_ALT_REQUIRED');
    expect(articleWriteRejectionOf(parsed(`> [!TIP]\n> ![ ](attachment:${IMAGE})`))).toBe('IMAGE_ALT_REQUIRED');
    expect(articleWriteRejectionOf(parsed(`[manual.pdf](attachment:${IMAGE})`))).toBe('FILE_NOT_ALLOWED');
    expect(articleWriteRejectionOf(parsed(`![x](attachment:${IMAGE})`))).toBeUndefined();
  });

  it('gives its words without marks, for the search', () => {
    expect(toArticlePlainText(parsed(`# T\n\n| a | **b** |\n| - | - |\n| c | |\n\n> [!NOTE]\n> [d](https://example.test) ![e](attachment:${IMAGE})`))).toBe('T\n\na · b\nc\n\nd e');
  });

  it('leaves the words of its images out for who counts what is read (ADR-0178 §1)', () => {
    expect(toArticlePlainText(parsed(`a ![b c](attachment:${IMAGE}) d\n\n| e |\n| - |\n| ![f](attachment:${IMAGE}) |`), { images: false }).match(/\w+/g)).toEqual(['a', 'd', 'e']);
  });

  it('reads the longest text allowed in little time, whatever it is made of', { timeout: 30_000 }, () => {
    for (const piece of ['| a |\n| - |\n', '> [!NOTE]\n> a\n\n', '```\n', '|', '> \n', '![', '![\\', `![x](video:${VIDEO})\n`, '![x](video:']) {
      // The time of the processor, not of the clock: next to the suites of the other packages, as in the CI, the clock counts the waiting too.
      const started = process.threadCpuUsage();
      parseArticleMarkdown(piece.repeat(Math.floor(50_000 / piece.length)));
      const { user, system } = process.threadCpuUsage(started);
      expect((user + system) / 1000, `milliseconds to read ${JSON.stringify(piece)} again and again`).toBeLessThan(1500);
    }
  });
});
