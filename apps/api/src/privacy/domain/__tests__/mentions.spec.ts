import { describe, expect, it } from 'vitest';
import { mentionFinder } from '../mentions.js';

/** ADR-0191 §4: the texts of other people that name the person are listed, so that the officer decides about each one. */
describe('where a text names somebody', () => {
  const find = mentionFinder(['Ana Pérez', 'ana@example.test', null, ' ']);

  it.each([
    ['their name', 'Please ask Ana Pérez about it', 'Please ask Ana Pérez about it'],
    ['without accents, in another case and split in two lines', 'Call ANA\n perez today', 'Call ANA perez today'],
    ['their address', 'It was sent to Ana@Example.test, twice', 'It was sent to Ana@Example.test, twice'],
    ['as two code points', 'Ana Pe\u0301rez', 'Ana Pérez'],
  ])('finds %s', (_, text, found) => {
    expect(find(text)).toBe(found);
  });

  it.each([
    ['a longer word', 'Juliana Pérezoso'],
    ['only the first name, which is of many', 'Ana called'],
    ['a longer address', 'juana@example.test'],
    ['nothing', ''],
  ])('does not find %s', (_, text) => {
    expect(find(text)).toBeUndefined();
  });

  it('shows only what is around, on both sides', () => {
    const found = find(`${'before '.repeat(40)}Ana Pérez${' after'.repeat(40)}`)!;
    expect(found).toMatch(/^….*Ana Pérez.*…$/);
    expect(found.length).toBeLessThan(200);
  });

  it('keeps its place after a letter that is written longer in lower case', () => {
    expect(find(`${'İ'.repeat(30)} Ana Pérez`)).toMatch(/Ana Pérez$/);
  });

  it('takes no sign of a name as a pattern, and finds nothing without a name or an address', () => {
    expect(mentionFinder(['A.B. (Ventas)'])('ask A.B. (Ventas) now')).toBe('ask A.B. (Ventas) now');
    expect(mentionFinder(['A.B. (Ventas)'])('ask AxBx Ventas now')).toBeUndefined();
    expect(mentionFinder([null, 'Al', ''])('Al is here')).toBeUndefined(); // too short to tell anybody apart
  });
});
