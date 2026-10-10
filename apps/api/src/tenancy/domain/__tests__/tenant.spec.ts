import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID } from '../../../../test/support/tenant.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { InvalidTenantDataError } from '../tenant.errors.js';
import { RESERVED_TENANT_SLUGS, ReservedTenantSlugs, Tenant, TenantStatus } from '../tenant.js';
import { DEFAULT_TENANT_ID, DEFAULT_TENANT_NAME, DEFAULT_TENANT_SLUG } from '../../../shared/kernel/default-tenant.js';

const BUILT_IN = ReservedTenantSlugs.of([]);
const create = (slug: string, id: TenantId = OTHER_TENANT_ID, reserved: ReservedTenantSlugs = BUILT_IN, name = 'Acme Corp') => Tenant.create({ id, slug, name }, reserved);

describe('Tenant (ADR-0030: the organization, isolation boundary above the product)', () => {
  it('is born active, in the shared location, with its id, slug and name and nothing else', () => {
    const tenant = expectOk(create('acme'));
    expect(tenant.toSnapshot()).toEqual({ id: OTHER_TENANT_ID, version: 0, slug: 'acme', name: 'Acme Corp', status: TenantStatus.ACTIVE, location: { kind: 'SHARED' } });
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

  // Decision 2026-10-10 (Q7): the name of the organization, shown to its agents (`GET /v1/me`): required, trimmed, 1 to 100 characters.
  it.each([['  Acme Corp  ', 'Acme Corp'], ['A', 'A'], ['x'.repeat(100), 'x'.repeat(100)]])('takes the name %j as %j: trimmed', (name, expected) => {
    expect(expectOk(create('acme', OTHER_TENANT_ID, BUILT_IN, name)).name).toBe(expected);
  });

  it.each([['empty', ''], ['blank', '   '], ['more than 100 characters', 'x'.repeat(101)]])('refuses a name that is %s, naming the field only', (_, name) => {
    const error = expectErr(create('acme', OTHER_TENANT_ID, BUILT_IN, name), InvalidTenantDataError);
    expect(error.field).toBe('name');
  });

  it.each(['www', 'app', 'api', 'admin', 'ops', 'console', 'status', 'docs', 'mail', 'help'])('refuses the reserved subdomain %s (ADR-0030 §7)', (slug) => {
    expect(RESERVED_TENANT_SLUGS.has(slug)).toBe(true);
    expect(expectErr(create(slug), InvalidTenantDataError).field).toBe('slug');
  });

  // Decision 2026-10-09: `default` belongs to the default tenant only, whatever the configuration says.
  it('always refuses the slug of the default tenant to any other tenant', () => {
    expect(RESERVED_TENANT_SLUGS.has(DEFAULT_TENANT_SLUG)).toBe(true);
    expect(expectErr(create(DEFAULT_TENANT_SLUG), InvalidTenantDataError).field).toBe('slug');
    expect(expectErr(create(DEFAULT_TENANT_SLUG, DEFAULT_TENANT_ID), InvalidTenantDataError).field).toBe('slug'); // not even with its id: only its own factory
  });

  it('creates the default tenant only through its own factory, with its fixed id and slug and the name it is given, by the same rule', () => {
    expect(expectOk(Tenant.createDefault(DEFAULT_TENANT_NAME)).toSnapshot()).toEqual({ id: DEFAULT_TENANT_ID, version: 0, slug: DEFAULT_TENANT_SLUG, name: 'Default organization', status: TenantStatus.ACTIVE, location: { kind: 'SHARED' } });
    expect(expectOk(Tenant.createDefault(' Acme Desk ')).name).toBe('Acme Desk');
    expect(expectErr(Tenant.createDefault(' '), InvalidTenantDataError).field).toBe('name');
  });

  it('refuses the slugs the installation reserved by configuration, on top of the built-in ones', () => {
    const configured = ReservedTenantSlugs.of(['acme', 'globex']);
    expect(expectErr(create('acme', OTHER_TENANT_ID, configured), InvalidTenantDataError).field).toBe('slug');
    expect(expectErr(create('www', OTHER_TENANT_ID, configured), InvalidTenantDataError).field).toBe('slug'); // the built-in list still holds
    expect(expectOk(create('initech', OTHER_TENANT_ID, configured)).slug).toBe('initech');
    expect(expectOk(create('acme')).slug).toBe('acme'); // only where it was configured
  });

  it('refuses an id that is not a canonical UUID', () => {
    expect(expectErr(create('acme', TenantId('not-an-id')), InvalidTenantDataError).field).toBe('id');
  });

  describe('its data location (ADR-0030 §2)', () => {
    const inDatabase = (database: string) => Tenant.create({ id: OTHER_TENANT_ID, slug: 'acme', name: 'Acme Corp', database }, BUILT_IN);

    it('lives in a database of its own, on the same cluster, when it is created with one', () => {
      expect(expectOk(inDatabase('tenant_acme')).toSnapshot().location).toEqual({ kind: 'DATABASE', database: 'tenant_acme' });
      expect(expectOk(inDatabase('tenant_acme')).location).toEqual({ kind: 'DATABASE', database: 'tenant_acme' });
    });

    it('stays in the shared location otherwise, the default tenant included', () => {
      expect(expectOk(create('acme')).location).toEqual({ kind: 'SHARED' });
      expect(expectOk(Tenant.createDefault(DEFAULT_TENANT_NAME)).location).toEqual({ kind: 'SHARED' });
    });

    it.each(['a', 'tenant_acme', 'acme-2', '9lives', 'x'.repeat(63)])('takes %s as a database name', (database) => {
      expect(expectOk(inDatabase(database)).location).toEqual({ kind: 'DATABASE', database });
    });

    it.each([
      ['empty', ''],
      ['upper case (MongoDB refuses two names that differ only in case)', 'Tenant_acme'],
      ['a dot', 'tenant.acme'],
      ['a slash', 'tenant/acme'],
      ['a space', 'tenant acme'],
      ['a dollar sign', 'tenant$acme'],
      ['a leading hyphen', '-acme'],
      ['a leading underscore', '_acme'],
      ['more than 63 characters', 'x'.repeat(64)],
      ['a database of the server itself: admin', 'admin'],
      ['a database of the server itself: local', 'local'],
      ['a database of the server itself: config', 'config'],
    ])('refuses a database name with %s', (_, database) => {
      expect(expectErr(inDatabase(database), InvalidTenantDataError).field).toBe('database');
    });

    it('rebuilds a database location from a snapshot and hands out a copy', () => {
      const snapshot = { id: OTHER_TENANT_ID, version: 1, slug: 'acme', name: 'Acme Corp', status: TenantStatus.ACTIVE, location: { kind: 'DATABASE' as const, database: 'tenant_acme' } };
      const tenant = Tenant.fromSnapshot(snapshot);
      expect(tenant.toSnapshot()).toEqual(snapshot);
      expect(tenant.toSnapshot().location).not.toBe(tenant.toSnapshot().location);
    });
  });

  it('rebuilds from a snapshot without validating again, and hands out copies', () => {
    const snapshot = { id: OTHER_TENANT_ID, version: 3, slug: 'acme', name: 'Acme Corp', status: TenantStatus.SUSPENDED, location: { kind: 'SHARED' as const } };
    const tenant = Tenant.fromSnapshot(snapshot);
    expect(tenant.version).toBe(3);
    expect(tenant.status).toBe(TenantStatus.SUSPENDED);
    expect(tenant.toSnapshot()).toEqual(snapshot);
    expect(tenant.toSnapshot()).not.toBe(tenant.toSnapshot());
  });
});
