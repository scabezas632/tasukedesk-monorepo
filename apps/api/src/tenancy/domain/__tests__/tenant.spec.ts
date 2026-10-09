import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID } from '../../../../test/support/tenant.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { InvalidTenantDataError } from '../tenant.errors.js';
import { RESERVED_TENANT_SLUGS, Tenant, TenantStatus } from '../tenant.js';

const create = (slug: string, id: TenantId = OTHER_TENANT_ID) => Tenant.create({ id, slug });

describe('Tenant (ADR-0030: the organization, isolation boundary above the product)', () => {
  it('is born active, in the shared location, with its id and slug and nothing else', () => {
    const tenant = expectOk(create('acme'));
    expect(tenant.toSnapshot()).toEqual({ id: OTHER_TENANT_ID, version: 0, slug: 'acme', status: TenantStatus.ACTIVE, location: { kind: 'SHARED' } });
    expect(tenant.peekEvents()).toEqual([]); // no event contract exists for tenants yet: nothing reaches the outbox
  });

  it.each(['a', 'acme', 'acme-corp', 'a1', '9lives', 'x'.repeat(63)])('takes %s as a slug: a lowercase DNS label', (slug) => {
    expect(expectOk(create(slug)).slug).toBe(slug);
  });

  it.each([
    ['empty', ''],
    ['upper case', 'Acme'],
    ['a dot (two labels)', 'acme.corp'],
    ['an underscore', 'acme_corp'],
    ['a space', 'acme corp'],
    ['a leading hyphen', '-acme'],
    ['a trailing hyphen', 'acme-'],
    ['hyphens in the third and fourth places (reserved for IDNA, RFC 5891)', 'xn--acme'],
    ['more than 63 characters', 'x'.repeat(64)],
    ['a non-ASCII letter', 'acmé'],
  ])('refuses a slug with %s, naming the field only', (_, slug) => {
    const error = expectErr(create(slug), InvalidTenantDataError);
    expect(error.field).toBe('slug');
    if (slug !== '') expect(error.message).not.toContain(slug);
  });

  it.each(['www', 'app', 'api', 'admin', 'ops', 'console', 'status', 'docs', 'mail', 'help'])('refuses the reserved subdomain %s (ADR-0030 §7)', (slug) => {
    expect(RESERVED_TENANT_SLUGS.has(slug)).toBe(true);
    expect(expectErr(create(slug), InvalidTenantDataError).field).toBe('slug');
  });

  it('refuses an id that is not a canonical UUID', () => {
    expect(expectErr(create('acme', TenantId('not-an-id')), InvalidTenantDataError).field).toBe('id');
  });

  it('rebuilds from a snapshot without validating again, and hands out copies', () => {
    const snapshot = { id: OTHER_TENANT_ID, version: 3, slug: 'acme', status: TenantStatus.SUSPENDED, location: { kind: 'SHARED' as const } };
    const tenant = Tenant.fromSnapshot(snapshot);
    expect(tenant.version).toBe(3);
    expect(tenant.status).toBe(TenantStatus.SUSPENDED);
    expect(tenant.toSnapshot()).toEqual(snapshot);
    expect(tenant.toSnapshot()).not.toBe(tenant.toSnapshot());
  });
});
