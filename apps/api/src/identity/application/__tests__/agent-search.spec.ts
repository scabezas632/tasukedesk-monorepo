import { describe, expect, it } from 'vitest';
import { searchTokens } from '../../../contacts/application/contact-search.js';
import { nameWords } from '../agent-search.js';

describe('nameWords: how a search reads a text', () => {
  it.each(['García Ana', 'ana   garcía, ANA', 'Zoé-Núñez 2', '...', '.*(a|b)', 'Øyvind straße'])('reads %j as the search of contacts does', (text) => {
    expect(nameWords(text)).toEqual(searchTokens(text));
  });

  // The words are matched against the name as it is stored, which has its syllables whole.
  it('keeps whole a letter that is not one with a mark, such as a syllable of Korean', () => {
    expect([nameWords('김민수'), nameWords('김민수'.normalize('NFD')), nameWords('がく'), nameWords('أحمد')]).toEqual([['김민수'], ['김민수'], ['かく'], ['احمد']]);
  });
});
