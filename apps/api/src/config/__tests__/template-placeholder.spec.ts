import { describe, expect, it } from 'vitest';
import { isTemplatePlaceholder } from '../template-placeholder.js';

// F81: a value copied from an env template and never filled in fails the boot, not a sign-in later.
describe('isTemplatePlaceholder', () => {
  it.each(['<generated secret>', ' <shared dev OIDC client secret> ', '<>'])('takes %j for a placeholder: it starts with < and ends with >, once trimmed', (value) => {
    expect(isTemplatePlaceholder(value)).toBe(true);
  });

  it.each(['', 'dev-secret', '<starts only', 'ends only>', 'a<b>c', 'ab'.repeat(32)])('takes %j for a value', (value) => {
    expect(isTemplatePlaceholder(value)).toBe(false);
  });
});
