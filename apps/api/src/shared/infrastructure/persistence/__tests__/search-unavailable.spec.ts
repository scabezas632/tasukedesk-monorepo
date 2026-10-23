import { describe, expect, it } from 'vitest';
import { isSearchUnavailable } from '../search-unavailable.js';

// ADR-0082 §3: only a store WITHOUT search falls back to the text indexes; any other failure is a failure.
describe('isSearchUnavailable', () => {
  it.each([
    { what: 'UnrecognizedPipelineStage (40324): a server that does not know $search', error: { code: 40324 }, expected: true },
    { what: 'CommandNotSupported (115)', error: { code: 115 }, expected: true },
    { what: 'SearchNotEnabled (31082): MongoDB Community without mongot', error: { code: 31082, codeName: 'SearchNotEnabled' }, expected: true },
    { what: 'an unrelated server code (a duplicate key)', error: { code: 11000 }, expected: false },
    { what: 'a code given as a string', error: { code: '31082' }, expected: false },
    { what: 'an error without a code', error: new Error('network'), expected: false },
    { what: 'null', error: null, expected: false },
    { what: 'a string', error: 'SearchNotEnabled', expected: false },
    { what: 'a number', error: 31082, expected: false },
    { what: 'undefined', error: undefined, expected: false },
  ])('$what → $expected', ({ error, expected }) => {
    expect(isSearchUnavailable(error)).toBe(expected);
  });
});
