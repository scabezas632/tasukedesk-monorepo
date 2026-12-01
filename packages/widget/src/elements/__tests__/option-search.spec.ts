import { describe, expect, it } from 'vitest';
import { foldText, isSearchable, matchingOptions } from '../option-search.js';

const options = [
  { value: 'p1', label: 'Obra Las Condes' },
  { value: 'p2', label: 'Edificio Viña del Mar' },
  { value: 'p3', label: 'Torre Ñuñoa' },
  { value: 'p4', label: 'Condominio Peñalolén' },
];
const many = (count: number) => Array.from({ length: count }, (_, index) => ({ value: `v${index}`, label: `Option ${index}` }));

describe('option search', () => {
  it('folds a text to compare it without case or accents', () => {
    expect(foldText('Peñalolén ÁRBOL')).toBe('penalolen arbol');
  });

  it('keeps the options whose label holds the text, without case or accents, in their order', () => {
    expect(matchingOptions(options, 'CONDE').map((option) => option.value)).toEqual(['p1']);
    expect(matchingOptions(options, 'vina').map((option) => option.value)).toEqual(['p2']);
    expect(matchingOptions(options, 'nuno').map((option) => option.value)).toEqual(['p3']);
    expect(matchingOptions(options, 'cond').map((option) => option.value)).toEqual(['p1', 'p4']);
    expect(matchingOptions(options, 'xyz')).toEqual([]);
  });

  it('keeps every option for a blank text', () => {
    expect(matchingOptions(options, '   ')).toEqual(options);
  });

  it('searches only a SELECT with more than 10 options', () => {
    expect(isSearchable({ type: 'SELECT', options: many(10) })).toBe(false);
    expect(isSearchable({ type: 'SELECT', options: many(11) })).toBe(true);
    expect(isSearchable({ type: 'MULTI_SELECT', options: many(11) })).toBe(false);
  });
});
