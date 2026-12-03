import { describe, expect, it } from 'vitest';
import { messageTableSchema } from '../tickets.js';

// ADR-0137 §5: where a data table stands in a PLAIN body, as offsets of `body` like the link marks.
describe('messageTableSchema (ADR-0137 §5)', () => {
  it('accepts an offset and a length in UTF-16 code units', () => {
    expect(messageTableSchema.parse({ start: 0, length: 12 })).toEqual({ start: 0, length: 12 });
  });

  it.each([
    ['a negative start', { start: -1, length: 3 }],
    ['an empty table', { start: 0, length: 0 }],
    ['a fractional offset', { start: 1.5, length: 3 }],
    ['a missing length', { start: 0 }],
  ])('rejects %s', (_, mark) => {
    expect(messageTableSchema.safeParse(mark).success).toBe(false);
  });
});
