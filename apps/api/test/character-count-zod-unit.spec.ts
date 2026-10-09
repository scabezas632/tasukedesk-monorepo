import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { characterCount } from '../src/shared/kernel/text.js';

// Here, not in the kernel: the domain never imports Zod (tasuke-architecture), and this folder may import both to tie them together.
/**
 * Review R3: the configuration names are limited in characters in the domain (`characterCount`) and on the wire (Zod `.max()`), and the two must count the same unit, the code
 * points of the NFC form. If a Zod upgrade changes what `.max()` counts (to UTF-16 units or to graphemes), this fails before the API and the domain disagree.
 */
describe('Zod .max() counts the unit of characterCount (code points of the NFC form)', () => {
  const N = 5;
  const atLimit = (text: string) => z.string().normalize('NFC').max(N).safeParse(text).success;
  const domainAtLimit = (text: string) => characterCount(text.normalize('NFC')) <= N;

  it.each([
    ['characters outside the BMP (two UTF-16 units each) at the limit', '\u{1F600}'.repeat(N), true],
    ['characters outside the BMP, one more', '\u{1F600}'.repeat(N + 1), false],
    ['accents typed as two code points that compose, at the limit', 'é'.repeat(N), true],
    ['accents typed as two code points that compose, one more', 'é'.repeat(N + 1), false],
    ['one grapheme of five code points (a ZWJ family), at the limit', '\u{1F468}‍\u{1F469}‍\u{1F467}', true],
    ['one grapheme of six code points, one more', '\u{1F468}‍\u{1F469}‍\u{1F467}‍', false],
  ])('%s: both say %s', (_, text, accepted) => {
    expect(domainAtLimit(text), 'characterCount').toBe(accepted);
    expect(atLimit(text), 'zod').toBe(accepted);
  });
});
