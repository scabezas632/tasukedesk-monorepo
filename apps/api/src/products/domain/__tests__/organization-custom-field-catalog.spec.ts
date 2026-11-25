import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { InvalidCustomFieldDataError } from '../custom-field.errors.js';
import { MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS, OrganizationCustomFieldCatalog } from '../organization-custom-field-catalog.js';
import type { AddOrganizationCustomFieldInput, OrganizationCustomFieldCatalogSnapshot } from '../organization-custom-field-catalog.js';
import {
  OrganizationCustomFieldArchivedError,
  OrganizationCustomFieldKeyTakenError,
  OrganizationCustomFieldLimitReachedError,
  OrganizationCustomFieldNotFoundError,
} from '../organization-custom-field.errors.js';

const GHOST = '00000000-0000-7000-8000-0000000000ee';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aCatalog = (): OrganizationCustomFieldCatalog => expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
const eventsOf = (catalog: OrganizationCustomFieldCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);
const forget = (catalog: OrganizationCustomFieldCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());
const plan = (more: Partial<AddOrganizationCustomFieldInput> = {}): AddOrganizationCustomFieldInput => ({
  key: 'plan',
  label: 'Plan',
  type: 'SELECT',
  options: [
    { value: 'basic', label: 'Básico' },
    { value: 'enterprise', label: 'Enterprise' },
  ],
  ...more,
});
const add = (catalog: OrganizationCustomFieldCatalog, input: AddOrganizationCustomFieldInput): string => expectOk(catalog.addField(input, ctx()));

describe('OrganizationCustomFieldCatalog (ADR-0120 §1: the shared field definitions of an organization as one versioned aggregate)', () => {
  it('allows 30 active fields, a platform constant (§4)', () => {
    expect(MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS).toBe(30);
  });

  describe('open', () => {
    it('is the empty catalog of the organization, its id the tenant id, at version 0, recording nothing', () => {
      const catalog = aCatalog();
      expect(catalog.toSnapshot()).toEqual({ id: TEST_TENANT_ID, version: 0, fields: [] });
      expect(catalog.tenantId).toBe(TEST_TENANT_ID);
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('refuses a tenant id that is not a UUID', () => {
      expectErr(OrganizationCustomFieldCatalog.open('not-a-tenant'), InvalidCustomFieldDataError);
    });
  });

  describe('addField', () => {
    it('adds a definition with the data of an ADR-0118 field and no product part, recording only its id and key', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan({ label: '  Plan  ', help: 'Lo que contrató' }));
      expect(catalog.field(id)).toEqual({
        id,
        key: 'plan',
        label: 'Plan',
        help: 'Lo que contrató',
        type: 'SELECT',
        fill: 'MANUAL',
        source: 'STATIC',
        trust: null,
        options: [
          { value: 'basic', label: 'Básico' },
          { value: 'enterprise', label: 'Enterprise' },
        ],
        archived: false,
      });
      expect(eventsOf(catalog)).toEqual([['products.organization-custom-field-added', { fieldId: id, key: 'plan' }]]);
      expect(catalog.peekEvents()[0]?.aggregateType).toBe('OrganizationCustomFieldCatalog');
      expect(catalog.peekEvents()[0]?.aggregateId).toBe(TEST_TENANT_ID);
      expect(catalog.peekEvents()[0]?.productId).toBeNull();
    });

    it('takes the fill modes, sources and trusts of ADR-0118 with the same rules', () => {
      const catalog = aCatalog();
      expect(catalog.field(add(catalog, { key: 'companyId', label: 'Empresa', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN' }))).toMatchObject({ fill: 'CONTEXT', trust: 'TOKEN' });
      expect(catalog.field(add(catalog, { key: 'project', label: 'Obra', type: 'SELECT', source: 'HOST' }))).toMatchObject({ source: 'HOST', options: [] });
      expectErr(catalog.addField({ key: 'ctx', label: 'X', type: 'TEXT', fill: 'CONTEXT' }, ctx()), InvalidCustomFieldDataError); // CONTEXT needs a trust
      expectErr(catalog.addField({ key: 'multi', label: 'X', type: 'MULTI_SELECT', fill: 'CONTEXT', trust: 'TOKEN' }, ctx()), InvalidCustomFieldDataError);
      expectErr(catalog.addField({ key: 'hostText', label: 'X', type: 'TEXT', source: 'HOST' }, ctx()), InvalidCustomFieldDataError);
    });

    it.each([
      ['key', { key: '1plan' }],
      ['label', { label: '   ' }],
      ['help', { help: 'x'.repeat(201) }],
      ['type', { type: 'COLOR' }],
      ['options', { options: [] }],
    ] as const)('refuses invalid %s with the field it names', (field, change) => {
      const error = expectErr(aCatalog().addField(plan(change), ctx()), InvalidCustomFieldDataError);
      expect(error.field).toBe(field);
    });

    it('refuses a key another field has, archived ones included, without regard to letter case', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan());
      expectErr(catalog.addField(plan({ key: 'PLAN' }), ctx()), OrganizationCustomFieldKeyTakenError);
      expectOk(catalog.archiveField(id, ctx()));
      expectErr(catalog.addField(plan({ key: 'Plan' }), ctx()), OrganizationCustomFieldKeyTakenError);
    });

    it('refuses a 31st active field, while archived ones do not count', () => {
      const catalog = aCatalog();
      const ids = Array.from({ length: MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS }, (_, i) => add(catalog, { key: `f${i}`, label: `F${i}`, type: 'TEXT' }));
      const error = expectErr(catalog.addField({ key: 'extra', label: 'X', type: 'TEXT' }, ctx()), OrganizationCustomFieldLimitReachedError);
      expect(error.limit).toBe(30);
      expectOk(catalog.archiveField(ids[0] ?? '', ctx()));
      expectOk(catalog.addField({ key: 'extra', label: 'X', type: 'TEXT' }, ctx()));
    });
  });

  describe('changeField', () => {
    it('changes the label, the help and the static options, recording only the id and the key; key, type, fill, source and trust stay', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan());
      forget(catalog);
      expectOk(catalog.changeField(id, { label: 'Plan contratado', help: 'Ver contrato', options: [{ value: 'basic', label: 'Básico' }, { value: 'pro', label: 'Pro' }] }, ctx()));
      expect(catalog.field(id)).toMatchObject({ key: 'plan', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', label: 'Plan contratado', help: 'Ver contrato', options: [{ value: 'basic' }, { value: 'pro' }] });
      expect(eventsOf(catalog)).toEqual([['products.organization-custom-field-changed', { fieldId: id, key: 'plan' }]]);
    });

    it('is idempotent: what the field already has records nothing', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan());
      forget(catalog);
      const field = catalog.field(id);
      expectOk(catalog.changeField(id, { label: field?.label ?? '', help: field?.help ?? null, options: field?.options ?? [] }, ctx()));
      expect(catalog.peekEvents()).toEqual([]);
    });

    it('refuses an unknown field, an archived one and invalid data', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan());
      expectErr(catalog.changeField(GHOST, { label: 'X' }, ctx()), OrganizationCustomFieldNotFoundError);
      expect(expectErr(catalog.changeField(id, { label: 'X', options: [] }, ctx()), InvalidCustomFieldDataError).field).toBe('options');
      expectOk(catalog.archiveField(id, ctx()));
      expectErr(catalog.changeField(id, { label: 'X', options: plan().options }, ctx()), OrganizationCustomFieldArchivedError);
    });
  });

  describe('archiveField and restoreField (§7: never deleted)', () => {
    it('archives and restores, idempotently, recording the id and the key', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan());
      forget(catalog);
      expectOk(catalog.archiveField(id, ctx()));
      expectOk(catalog.archiveField(id, ctx()));
      expect(catalog.field(id)?.archived).toBe(true);
      expectOk(catalog.restoreField(id, ctx()));
      expectOk(catalog.restoreField(id, ctx()));
      expect(catalog.field(id)?.archived).toBe(false);
      expect(eventsOf(catalog)).toEqual([
        ['products.organization-custom-field-archived', { fieldId: id, key: 'plan' }],
        ['products.organization-custom-field-restored', { fieldId: id, key: 'plan' }],
      ]);
    });

    it('refuses an unknown field and finds a known one in any letter case', () => {
      const catalog = aCatalog();
      const id = add(catalog, plan());
      expectErr(catalog.archiveField(GHOST, ctx()), OrganizationCustomFieldNotFoundError);
      expectErr(catalog.restoreField(GHOST, ctx()), OrganizationCustomFieldNotFoundError);
      expectOk(catalog.archiveField(id.toUpperCase(), ctx()));
    });

    it('refuses a restore that would exceed 30 active fields', () => {
      const catalog = aCatalog();
      const first = add(catalog, { key: 'f0', label: 'F0', type: 'TEXT' });
      expectOk(catalog.archiveField(first, ctx()));
      for (let i = 1; i <= MAX_ACTIVE_ORGANIZATION_CUSTOM_FIELDS; i += 1) add(catalog, { key: `f${i}`, label: `F${i}`, type: 'TEXT' });
      expectErr(catalog.restoreField(first, ctx()), OrganizationCustomFieldLimitReachedError);
    });
  });

  describe('fromSnapshot', () => {
    const snapshotOf = (): OrganizationCustomFieldCatalogSnapshot => {
      const catalog = aCatalog();
      add(catalog, plan());
      add(catalog, { key: 'companyId', label: 'Empresa', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN' });
      expectOk(catalog.archiveField(add(catalog, { key: 'old', label: 'Old', type: 'DATE' }), ctx()));
      return catalog.toSnapshot();
    };

    it('round-trips a snapshot as a copy', () => {
      const snapshot = snapshotOf();
      const catalog = OrganizationCustomFieldCatalog.fromSnapshot(snapshot);
      expect(catalog.toSnapshot()).toEqual(snapshot);
      catalog.fields()[0]?.options.push({ value: 'x', label: 'X' });
      expect(catalog.toSnapshot()).toEqual(snapshot);
    });

    it.each([
      ['a duplicated key', (s: OrganizationCustomFieldCatalogSnapshot) => ({ ...s, fields: [...s.fields, ...s.fields.slice(0, 1).map((f) => ({ ...f, id: GHOST, key: 'PLAN' }))] })],
      ['a key outside the format', (s: OrganizationCustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f, i) => (i === 0 ? { ...f, key: '_x' } : f)) })],
      ['invalid options', (s: OrganizationCustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f, i) => (i === 0 ? { ...f, options: [] } : f)) })],
      ['a CONTEXT field without trust', (s: OrganizationCustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f, i) => (i === 1 ? { ...f, trust: null } : f)) })],
    ])('throws on a stored catalog with %s: corruption, not a business outcome', (_, corrupt) => {
      expect(() => OrganizationCustomFieldCatalog.fromSnapshot(corrupt(snapshotOf()))).toThrow(/invariants/);
    });
  });
});
