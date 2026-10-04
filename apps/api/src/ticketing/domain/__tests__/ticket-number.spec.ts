import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { InvalidTicketDataError } from '../ticketing.errors.js';
import { TicketNumber, TRIAGE_PREFIX } from '../ticket-number.js';

describe('TicketNumber (ADR-0018: {PREFIX}-{sequence}, what people say, never what aggregates reference)', () => {
  it.each([
    ['IBU', 1042, 'IBU-1042'],
    ['AB', 1, 'AB-1'],
    ['ABCDE', 999_999_999, 'ABCDE-999999999'],
    [TRIAGE_PREFIX, 57, 'TRI-57'], // a triage ticket keeps the reserved prefix for good
  ])('writes %s and %i as %s', (prefix, sequence, text) => {
    const number = expectOk(TicketNumber.of(prefix, sequence));
    expect(number.toString()).toBe(text);
    expect(number.prefix).toBe(prefix);
    expect(number.sequence).toBe(sequence);
  });

  it.each([
    ['a prefix of one letter', 'A', 1],
    ['a prefix of six letters', 'ABCDEF', 1],
    ['a prefix in lower case', 'ibu', 1],
    ['a prefix with a digit', 'IB1', 1],
    ['a prefix with a space', 'IB U', 1],
    ['an empty prefix', '', 1],
    ['a sequence of zero (the counter starts at 1)', 'IBU', 0],
    ['a negative sequence', 'IBU', -3],
    ['a fractional sequence', 'IBU', 1.5],
    ['a sequence beyond the safe integers', 'IBU', Number.MAX_SAFE_INTEGER + 1],
    ['a sequence that is not a number', 'IBU', Number.NaN],
  ])('refuses %s', (_, prefix, sequence) => {
    expect(expectErr(TicketNumber.of(prefix, sequence), InvalidTicketDataError).field).toBe('number');
  });

  it('reserves TRI for triage: a product ticket never carries it', () => {
    expect(expectOk(TicketNumber.of(TRIAGE_PREFIX, 1)).isTriage()).toBe(true);
    expect(expectOk(TicketNumber.of('IBU', 1)).isTriage()).toBe(false);
  });

  it('compares by value', () => {
    expect(expectOk(TicketNumber.of('IBU', 7)).equals(expectOk(TicketNumber.of('IBU', 7)))).toBe(true);
    expect(expectOk(TicketNumber.of('IBU', 7)).equals(expectOk(TicketNumber.of('IBU', 8)))).toBe(false);
    expect(expectOk(TicketNumber.of('IBU', 7)).equals(expectOk(TicketNumber.of('IBX', 7)))).toBe(false);
  });
});
