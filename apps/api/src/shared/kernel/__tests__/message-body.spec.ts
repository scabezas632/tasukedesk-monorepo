import { parseMessageMarkdown } from '@tasuke/contracts/message-markdown';
import { describe, expect, it } from 'vitest';
import { checkMarkdownBody, documentOf, inlineReferencesOf, plainTextOf, searchTextOf, withoutAttachmentReferences } from '../message-body.js';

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

  it('answers a body that names none of the files exactly as it is, however it was written', () => {
    const written = `Uno  \\*dos\\* [otro.pdf](attachment:${KEPT})`;
    expect(without(written)).toBe(written);
  });

  it('answers null for a body that does not parse: a broken store, no text to rewrite', () => {
    expect(without('<b>uno</b>')).toBeNull();
  });
});
