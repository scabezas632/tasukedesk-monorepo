import { describe, expect, it } from 'vitest';
import { searchTokens } from '../../../contacts/application/contact-search.js';
import { nameWords } from '../agent-search.js';

describe('nameWords: how a search reads a text', () => {
  it.each(['García Ana', 'ana   garcía, ANA', 'Zoé-Núñez 2', '...', '.*(a|b)', 'Øyvind straße'])('reads %j as the search of contacts does', (text) => {
    expect(nameWords(text)).toEqual(searchTokens(text));
  });
});
