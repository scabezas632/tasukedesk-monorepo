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

  it('says it in the language of the file', () => {
    expect(withoutOthers(['Ana Soto'], 'en')('Ana Soto')).toBe('Another person');
  });

  it('replaces a name of two letters, and leaves the text alone without anybody', () => {
    expect(withoutOthers(['Li'], 'en')('Li is here, listening')).toBe('Another person is here, listening');
    expect(withoutOthers(['', ' '], 'en')('İ a\u0301')).toBe('İ a\u0301');
  });
});
