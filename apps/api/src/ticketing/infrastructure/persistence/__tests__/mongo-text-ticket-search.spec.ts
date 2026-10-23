import { describe, expect, it } from 'vitest';
import { textSearchOf } from '../mongo-text-ticket-search.js';

// ADR-0082 §5: no operators. `$text` reads a phrase in quotes and a word negated with a leading `-`; the adapter hands it words only.
describe('textSearchOf', () => {
  it('keeps the words as they are', () => {
    expect(textSearchOf('factura reembolso')).toBe('factura reembolso');
    expect(textSearchOf('IBU-1042')).toBe('IBU-1042'); // a hyphen inside a word is a delimiter, not a negation
  });

  it('drops every double quote, so no phrase reaches the store', () => {
    expect(textSearchOf('"factura duplicada"')).toBe('factura duplicada');
    expect(textSearchOf('fac"tura')).toBe('fac tura');
  });

  it('drops the minus that starts a word, so no negation reaches the store', () => {
    expect(textSearchOf('-factura')).toBe('factura');
    expect(textSearchOf('reembolso --factura')).toBe('reembolso factura');
    expect(textSearchOf('reembolso\t-factura')).toBe('reembolso factura');
  });

  it('answers undefined when no word is left', () => {
    expect(textSearchOf('"" -- "')).toBeUndefined();
    expect(textSearchOf('   ')).toBeUndefined();
  });
});
