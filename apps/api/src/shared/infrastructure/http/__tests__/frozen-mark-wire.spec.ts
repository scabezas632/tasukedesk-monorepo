import { describe, expect, it } from 'vitest';
import type { FrozenMark } from '../../../kernel/frozen-data.js';
import { withFrozenMark } from '../frozen-mark-wire.js';

const frozenAt = new Date('2027-01-09T12:00:00.000Z');

describe('withFrozenMark (ADR-0191 §5)', () => {
  it('says since when the data are frozen as ISO text, and whether the content is withheld', () => {
    expect(withFrozenMark({ id: 'a', frozenAt, contentWithheld: true })).toEqual({ id: 'a', frozenAt: '2027-01-09T12:00:00.000Z', contentWithheld: true });
    expect(withFrozenMark({ id: 'a', frozenAt })).toEqual({ id: 'a', frozenAt: '2027-01-09T12:00:00.000Z' });
  });

  it('adds nothing to what is not frozen', () => {
    const plain: FrozenMark & { readonly id: string } = { id: 'a' };
    expect(Object.keys(withFrozenMark(plain))).toEqual(['id']);
  });
});
