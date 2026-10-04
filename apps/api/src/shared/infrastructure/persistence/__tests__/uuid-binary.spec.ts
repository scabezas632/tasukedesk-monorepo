import { describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../uuid-binary.js';
import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';

describe('uuid binary conversion', () => {
  const id = '0198a4b2-7c3d-7e11-9a55-3f6b2c1d4e90';

  it('stores a canonical id as BSON binary subtype 4 (UUID)', () => {
    const binary = toBinary(id);
    expect(binary.sub_type).toBe(4);
    expect(binary.buffer.length).toBe(16);
  });

  it('round-trips to canonical lowercase text', () => {
    expect(fromBinary(toBinary(id))).toBe(id);
    expect(fromBinary(toBinary(id.toUpperCase()))).toBe(id);
  });

  it('rejects text that is not a uuid instead of storing it', () => {
    expect(() => toBinary('not-a-uuid')).toThrow();
  });

  it('keeps UUIDv7 creation order when compared byte by byte', () => {
    const ids = new UuidV7IdGenerator();
    const generated = Array.from({ length: 50 }, () => ids.next());
    const sorted = generated.map(toBinary).sort((a, b) => Buffer.compare(a.buffer, b.buffer)).map((b) => fromBinary(b));
    expect(sorted).toEqual(generated);
  });
});
