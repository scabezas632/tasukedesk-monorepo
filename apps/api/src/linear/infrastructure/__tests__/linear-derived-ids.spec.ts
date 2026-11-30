import { describe, expect, it } from 'vitest';
import { isCanonicalUuid } from '../../../shared/kernel/uuid.js';
import { linearDerivedIdOf } from '../linear-derived-ids.js';

const KEY = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d|2026-11-29T12:00:00.000Z|9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03';

/** ADR-0124 §6: the ids of what a change of an issue's state writes, the same on every try, so a retry finds instead of writing twice. */
describe('linearDerivedIdOf', () => {
  it('is a canonical UUID of version 4 (the format of `CommentCreateInput.id`), the same for the same purpose and key', () => {
    const id = linearDerivedIdOf('NOTICE', KEY);

    expect(isCanonicalUuid(id)).toBe(true);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(linearDerivedIdOf('NOTICE', KEY)).toBe(id);
  });

  it('differs for another purpose or another key', () => {
    expect(linearDerivedIdOf('NOTE', KEY)).not.toBe(linearDerivedIdOf('NOTICE', KEY));
    expect(linearDerivedIdOf('NOTE', `${KEY}x`)).not.toBe(linearDerivedIdOf('NOTE', KEY));
  });
});
