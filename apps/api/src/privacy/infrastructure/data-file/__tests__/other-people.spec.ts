import { describe, expect, it } from 'vitest';
import { withoutOthers } from '../other-people.js';

const clean = withoutOthers(['Juan Pérez', 'juan@example.test', 'Juan Pérez Soto'], 'es');

describe('the other people in a text of the person', () => {
  it.each([
    ['a name', 'Ask Juan Pérez today', 'Ask Otra persona today'],
    ['whatever the accents, the case and the spaces', 'JUAN\n  perez, and Juan Pe\u0301rez', 'Otra persona, and Otra persona'],
    ['the longest first', 'Juan Pérez Soto wrote', 'Otra persona wrote'],
    ['an address', 'Copy to Juan@Example.TEST.', 'Copy to Otra persona.'],
    ['a name in a file name', 'contrato_juan-perez.pdf', 'contrato_Otra persona.pdf'],
  ])('replaces %s', (_, text, cleaned) => {
    expect(clean(text)).toBe(cleaned);
  });

  it('replaces whole words only', () => {
    expect(clean('Juan Pérezoso and sanjuan@example.test')).toBe('Juan Pérezoso and sanjuan@example.test');
  });

  it.each([
    ['in an address of the web', 'https://app.test/p?email=juan%40example.test&name=Juan%20P%C3%A9rez#x', 'https://app.test/p?email=Otra persona&name=Otra persona#x'],
    ['with the spaces as signs', 'https://app.test/p?name=Juan+Perez&page=2', 'https://app.test/p?name=Otra persona&page=2'],
    ['written twice, as where to go back to', 'https://app.test/in?next=%2Fuser%3Femail%3Djuan%2540example.test', 'https://app.test/in?next=/user?email=Otra persona'],
    ['beside a sign that is broken', '%E9%40 juan%40example.test%', '%E9%40 Otra persona%'],
  ])('replaces them %s', (_, text, cleaned) => {
    expect(clean(text)).toBe(cleaned);
  });

  it('leaves an address of the web that names nobody as it was written', () => {
    const address = 'https://app.test/p?q=caf%C3%A9%20con+leche&n=100%';
    expect(clean(`See ${address}`)).toBe(`See ${address}`);
  });

  it('never takes the person for somebody else whose name is part of theirs', () => {
    const keeping = withoutOthers(['Ana', 'rojas@example.test', 'Ana Rojas Soto'], 'en', ['Ana Rojas', 'ana.rojas@example.test']);
    expect(keeping('ANA  ROJAS and Ana, ana_rojas.pdf, Ana Rojas Soto, ana.rojas@example.test, rojas@example.test')).toBe('ANA  ROJAS and Another person, ana_rojas.pdf, Another person, ana.rojas@example.test, Another person');
    expect(withoutOthers([], 'en', ['Ana Rojas'])('Ana Rojas')).toBe('Ana Rojas');
  });

  it('says it in the language of the file', () => {
    expect(withoutOthers(['Ana Soto'], 'en')('Ana Soto')).toBe('Another person');
  });

  it('replaces a name of two letters, and leaves the text alone without anybody', () => {
    expect(withoutOthers(['Li'], 'en')('Li is here, listening')).toBe('Another person is here, listening');
    expect(withoutOthers(['', ' '], 'en')('İ a\u0301')).toBe('İ a\u0301');
  });
});
