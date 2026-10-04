import { describe, expect, it } from 'vitest';
import { canonicalUuid, isCanonicalUuid } from '../uuid.js';

const LOWER = '0192b1c4-7a3e-7d2f-8a10-5c9e4b6d7f01';

describe('ids are canonical lowercase UUID text (the id generator and the stores agree on it)', () => {
  describe('isCanonicalUuid (what a domain invariant demands)', () => {
    it('accepts the canonical lowercase form only', () => {
      expect(isCanonicalUuid(LOWER)).toBe(true);
      expect(isCanonicalUuid(LOWER.toUpperCase())).toBe(false);
    });

    it.each(['', 'not-a-uuid', `${LOWER}0`, ` ${LOWER}`, LOWER.replaceAll('-', ''), `{${LOWER}}`])('rejects %j', (value) => {
      expect(isCanonicalUuid(value)).toBe(false);
    });
  });

  describe('canonicalUuid (what an adapter does with an id it was handed)', () => {
    it('lowercases a valid UUID in any case, so the other spelling finds the same row', () => {
      expect(canonicalUuid(LOWER.toUpperCase())).toBe(LOWER);
      expect(canonicalUuid('0192B1c4-7A3e-7d2F-8a10-5C9e4b6D7f01')).toBe(LOWER);
      expect(canonicalUuid(LOWER)).toBe(LOWER);
    });

    it.each(['', 'not-a-uuid', `${LOWER}0`, ` ${LOWER}`, LOWER.replaceAll('-', '')])('answers undefined for %j: it never invents an id', (value) => {
      expect(canonicalUuid(value)).toBeUndefined();
    });
  });
});
