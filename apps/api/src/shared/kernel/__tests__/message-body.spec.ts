import { describe, expect, it } from 'vitest';
import { checkMarkdownBody, documentOf, inlineReferencesOf, plainTextOf, searchTextOf } from '../message-body.js';

const FILE = '01900000-0000-7000-8000-00000000f001';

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
