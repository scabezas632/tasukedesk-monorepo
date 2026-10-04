import { describe, expect, it } from 'vitest';
import { UuidV7IdGenerator } from '../uuid-v7-id-generator.js';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('UuidV7IdGenerator', () => {
  const generator = new UuidV7IdGenerator();

  it('generates canonical lowercase UUIDv7 text', () => {
    expect(generator.next()).toMatch(UUID_V7);
  });

  it('generates unique ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generator.next()));
    expect(ids.size).toBe(1000);
  });

  it('generates ids that sort in creation order, also within the same millisecond', () => {
    const ids = Array.from({ length: 1000 }, () => generator.next());
    expect([...ids].sort()).toEqual(ids);
  });

  it('embeds the current time in the first 48 bits', () => {
    const before = Date.now();
    const id = generator.next();
    const after = Date.now();
    const timestamp = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
  });
});
