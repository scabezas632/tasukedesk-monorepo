// @vitest-environment happy-dom
import { ARTICLE_MARKDOWN_REJECTIONS, MARKDOWN_REJECTIONS, parseArticleMarkdown } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { articleMarkdown, contentOfArticle, pastedHtmlForArticle } from '../article-text';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const VIDEO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
const text = (value: string, ...marks: NonNullable<JSONContent['marks']>): JSONContent => ({ type: 'text', text: value, ...(marks.length > 0 ? { marks } : {}) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const row = (...cells: JSONContent[][]): JSONContent => ({ type: 'tableRow', content: cells.map((content) => ({ type: 'tableCell', ...(content.length === 0 ? {} : { content }) })) });
const table = (...rows: JSONContent[]): JSONContent => ({ type: 'table', content: rows });
const callout = (kind: string, ...content: JSONContent[]): JSONContent => ({ type: 'callout', attrs: { kind }, content });
const video = (title: string): JSONContent => ({ type: 'video', attrs: { videoId: VIDEO, title } });
const written = (...content: JSONContent[]): string => articleMarkdown(doc(...content)).markdown;

describe('the text of an article in the editor (ADR-0170 §1)', () => {
  const DOCUMENT = doc(
    { type: 'heading', attrs: { level: 1 }, content: [text('Pasos')] },
    table(row([text('Plan')], [text('Qué incluye')]), row([text('Básico', { type: 'bold' })], [text('Un '), text('a|b', { type: 'code' })]), row([], [{ type: 'attachmentImage', attrs: { attachmentId: IMAGE, alt: 'El menú' } }])),
    callout('WARNING', paragraph(text('Guarda antes.')), { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('uno'))] }] }),
    video('Cómo entrar [paso 1]'),
    paragraph(text('fin')),
  );
  const MARKDOWN = ['# Pasos', '', '| Plan | Qué incluye |', '| --- | --- |', '| **Básico** | Un `a\\|b` |', `|  | ![El menú](attachment:${IMAGE}) |`, '', '> [!WARNING]', '> Guarda antes.', '>', '> - uno', '', `![Cómo entrar \\[paso 1\\]](video:${VIDEO})`, '', 'fin'].join('\n');

  it('is written as the markdown of the articles, which reads back as the same document', () => {
    const { markdown, document } = articleMarkdown(DOCUMENT);
    expect(markdown).toBe(MARKDOWN);
    expect(parseArticleMarkdown(markdown)).toEqual({ ok: true, document });
  });

  it('opens as it was written', () => {
    const opened = contentOfArticle(MARKDOWN);
    expect(opened).toEqual(DOCUMENT);
    expect(articleMarkdown(opened).markdown).toBe(MARKDOWN);
    expect(contentOfArticle('<b>no</b>')).toEqual(doc(paragraph(text('<b>no</b>')))); // it never should: shown as the words it is
    expect(contentOfArticle('')).toEqual(doc({ type: 'paragraph' }));
  });

  it('fills the rows that are shorter than the longest one', () => {
    expect(written(table(row([text('a')]), row([text('b')], [text('c')])))).toBe('| a |  |\n| --- | --- |\n| b | c |');
  });

  it('writes a table wider than the API takes as it is, so the API says so instead of the panel changing it', () => {
    const cells = Array.from({ length: 9 }, (_, index) => [text(String(index))]);
    expect(written(table(row(...cells)))).toBe(`| ${cells.map((_, index) => String(index)).join(' | ')} |\n|${' --- |'.repeat(9)}`);
  });

  it('leaves out a callout with nothing in it, and one level of quote inside one', () => {
    expect(written(callout('TIP', { type: 'paragraph' }), paragraph(text('sigue')))).toBe('sigue');
    expect(written(callout('NOTE', { type: 'blockquote', content: [paragraph(text('citado'))] }))).toBe('> [!NOTE]\n> citado');
  });

  it('writes a video without a title as it is, so the API says so instead of the panel losing it', () => {
    expect(written(video(' '))).toBe(`![](video:${VIDEO})`);
  });

  it('keeps the words of a cell whose formatting would not read back', () => {
    const { markdown } = articleMarkdown(doc(table(row([text('a.', { type: 'bold' }), text('b')]))));
    expect(parseArticleMarkdown(markdown)).toMatchObject({ ok: true });
    expect(markdown).toBe('| **a**.b |\n| --- |');
  });

  it('keeps what looks like a table or a callout as the words that were typed', () => {
    const typed = doc(paragraph(text('| a | b |'), { type: 'hardBreak' }, text('| --- | --- |')), { type: 'blockquote', content: [paragraph(text('[!NOTE] ojo'))] });
    const { markdown } = articleMarkdown(typed);
    expect(contentOfArticle(markdown)).toEqual(typed);
  });

  it('leads a link copied from the panel where its redirect page leads, in a cell and in a callout too', () => {
    const link = text('guía', { type: 'link', attrs: { href: 'https://desk.example.test/redirect?url=https%3A%2F%2Fexample.com%2Fguia' } });
    const { markdown } = articleMarkdown(doc(table(row([link])), callout('NOTE', paragraph(link))), 'https://desk.example.test');
    expect(markdown).toBe('| [guía](https://example.com/guia) |\n| --- |\n\n> [!NOTE]\n> [guía](https://example.com/guia)');
  });
});

it('has words for every reason the API refuses the text of an article with', () => {
  for (const { dojo, tickets } of [es, en]) {
    const said = { ...tickets.editor.reasons, ...dojo.article.reasons };
    const reasons = [...MARKDOWN_REJECTIONS, ...ARTICLE_MARKDOWN_REJECTIONS, 'REQUIRED', 'TOO_LONG', 'TOO_MANY_IMAGES', 'IMAGE_NOT_FOUND', 'TOO_MANY_VIDEOS', 'VIDEO_NOT_FOUND'];
    expect(reasons.filter((reason) => !(reason in said))).toEqual([]);
  }
});

describe('what is pasted into an article', () => {
  const clean = (html: string): string => pastedHtmlForArticle(html).replace(/\s+/g, ' ').replace(/> </g, '><').trim();

  it('keeps a table, each cell on one line', () => {
    expect(clean('<table><tbody><tr><td><p>uno</p><p>dos</p></td><td>tres<br>cuatro</td></tr></tbody></table>')).toBe('<table><tbody><tr><td>uno dos</td><td>tres cuatro</td></tr></tbody></table>');
    expect(clean('<table><tr><td><ul><li><b>uno</b></li><li>dos</li></ul></td></tr></table>')).toContain('<td><b>uno</b> dos</td>');
  });

  it('reads the title of a table before it, and a table inside a cell as the words of that cell', () => {
    expect(clean('<table><caption>Planes</caption><tbody><tr><td>a</td></tr></tbody></table>')).toBe('<p>Planes</p><table><tbody><tr><td>a</td></tr></tbody></table>');
    expect(clean('<table><tbody><tr><td><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table></td></tr></tbody></table>')).toBe('<table><tbody><tr><td>a b</td></tr></tbody></table>');
  });

  it('reads merged cells as separate ones, the words in the first, and fills the short rows', () => {
    const html = '<table><tbody><tr><td colspan="2">Plan</td><td>Precio</td></tr><tr><td rowspan="2">a</td><td>b</td><td>1</td></tr><tr><td>c</td></tr></tbody></table>';
    expect(clean(html)).toBe('<table><tbody><tr><td>Plan</td><td></td><td>Precio</td></tr><tr><td>a</td><td>b</td><td>1</td></tr><tr><td></td><td>c</td><td></td></tr></tbody></table>');
  });

  it('leaves the rest as it came', () => {
    expect(clean('<p>Hola <b>Jane</b></p>')).toBe('<p>Hola <b>Jane</b></p>');
  });
});
