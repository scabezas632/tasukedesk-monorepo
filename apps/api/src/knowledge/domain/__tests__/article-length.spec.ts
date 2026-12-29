import { describe, expect, it } from 'vitest';
import { minutesOf, wordsIn } from '../article-length.js';

const IMAGE = '00000000-0000-7000-8000-0000000000f1';
const words = (count: number): string => Array.from({ length: count }, (_, i) => `palabra${i}`).join(' ');

/** ADR-0178 §1: how long an article takes, from what it says and what it shows. */
describe('the length of an article', () => {
  it.each([
    [0, 1],
    [40, 1],
    [299, 1],
    [300, 2],
    [2000, 10],
  ])('reads %i words in %i minutes, at 200 a minute and never less than one', (count, minutes) => {
    expect(minutesOf(wordsIn(words(count)))).toBe(minutes);
  });

  it('counts what is read, not the marks nor where a link goes', () => {
    const text = '## Crear un folio\n\n- Abre **Libro** de obra\n- Lee la [guía](https://ayuda.example.test/una/direccion/muy/larga)\n\n> [!TIP]\n> Guarda siempre.';
    expect(wordsIn(text)).toBe(12);
  });

  it('does not count the words of an image, which are for who cannot see it', () => {
    expect(wordsIn(`Abre el menú.\n\n![Una captura del menú abierto](attachment:${IMAGE})`)).toBe(3);
  });

  it('adds what its video lasts before it rounds', () => {
    expect(minutesOf(100, 150)).toBe(3); // half a minute and two and a half
    expect(minutesOf(0, 20)).toBe(1);
  });
});
