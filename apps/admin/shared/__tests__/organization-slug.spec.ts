import { describe, expect, it } from 'vitest';
import { isOrganizationSlug } from '../utils/organization-slug';

describe('the slug of an organization (S9, F83d)', () => {
  it.each(['acme', 'a', 'globex-2', '0day', 'x'.repeat(63)])('takes %s', (label) => {
    expect(isOrganizationSlug(label)).toBe(true);
  });

  it.each(['', 'Acme', '-acme', 'acme-', 'ac_me', 'a.b', 'xn--acme', 'ab--cd', 'x'.repeat(64)])('refuses %j', (label) => {
    expect(isOrganizationSlug(label)).toBe(false);
  });
});
