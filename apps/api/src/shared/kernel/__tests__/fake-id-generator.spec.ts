import { describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { canonicalUuid } from '../uuid.js';

// The keyset pages of the e2e tests order by id, newest first, and "newest" is read from the id: the generator of the e2e world must make ids that sort in the order they were made.
describe('FakeIdGenerator (the id generator of the e2e worlds)', () => {
  it('makes ids that sort, as text, in the order they were made, across the digit boundaries of the hexadecimal counter', () => {
    const generator = new FakeIdGenerator();
    const ids = Array.from({ length: 5000 }, () => generator.next());
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('makes ids that are canonical UUIDs, so the code that parses them accepts them', () => {
    const id = new FakeIdGenerator().next();
    expect(canonicalUuid(id)).toBe(id);
  });
});
