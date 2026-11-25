import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog, MAX_ACTIVE_CUSTOM_FIELDS, customFieldUnificationProblem } from '../custom-field-catalog.js';
import type { AddCustomFieldInput, AdoptableCustomFieldDefinition, CustomFieldCatalogSnapshot } from '../custom-field-catalog.js';
import {
  CustomFieldArchivedError,
  CustomFieldKeyTakenError,
  CustomFieldNotFoundError,
  CustomFieldSharedWithOrganizationError,
  CustomFieldUnificationIneligibleError,
  CustomFieldUnificationNotFoundError,
  CustomFieldUnifyingError,
} from '../custom-field.errors.js';
import { OrganizationCustomFieldArchivedError } from '../organization-custom-field.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ORG_PLAN = '00000000-0000-7000-8000-00000000f001';
const ORG_OTHER = '00000000-0000-7000-8000-00000000f002';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const eventsOf = (catalog: CustomFieldCatalog) => catalog.peekEvents().map((e) => [e.type, e.payload]);
const forget = (catalog: CustomFieldCatalog): void => catalog.acknowledgeEvents(catalog.peekEvents());

/** The organization's `Plan` (static SELECT): basic, pro and enterprise. */
const orgPlan = (change: Partial<AdoptableCustomFieldDefinition> = {}): AdoptableCustomFieldDefinition => ({
  id: ORG_PLAN,
  key: 'Plan',
  label: 'Plan contratado',
  help: null,
  type: 'SELECT',
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [
    { value: 'basic', label: 'Básico' },
    { value: 'pro', label: 'Pro' },
    { value: 'enterprise', label: 'Enterprise' },
  ],
  archived: false,
  ...change,
});

const LOCAL_PLAN: AddCustomFieldInput = { key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'pro', label: 'Profesional' }], defaultRule: 'REQUIRED', sharedWithIntegrations: true };

/** A product with its own `plan` (the local field), a CHECKBOX `vip` before it and a TEXT `detail` raised to REQUIRED when the plan is pro. */
function aProduct(): { catalog: CustomFieldCatalog; plan: string; vip: string; detail: string } {
  const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
  const vip = expectOk(catalog.addField({ key: 'vip', label: 'VIP', type: 'CHECKBOX' }, ctx()));
  const plan = expectOk(catalog.addField({ ...LOCAL_PLAN, condition: { fieldId: vip, values: ['true'], raiseTo: 'OPTIONAL' } }, ctx()));
  const detail = expectOk(catalog.addField({ key: 'detail', label: 'Detalle', type: 'TEXT', condition: { fieldId: plan, values: ['pro'], raiseTo: 'REQUIRED' } }, ctx()));
  forget(catalog);
  return { catalog, plan, vip, detail };
}

describe('CustomFieldCatalog unifying a field of the product with an organization field (ADR-0120 §5 «Unificar»)', () => {
  describe('customFieldUnificationProblem', () => {
    const local = { key: 'plan', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [{ value: 'basic', label: 'x' }] } as const;

    it('accepts the same key in another letter case, the same kind and options the organization field has', () => {
      expect(customFieldUnificationProblem(local, orgPlan())).toBeUndefined();
    });

    it.each([
      ['KEY', { key: 'planId' }],
      ['TYPE', { type: 'MULTI_SELECT' as const }],
      ['FILL', { fill: 'SUGGESTED' as const }],
      ['SOURCE', { source: 'HOST' as const, options: [] }],
      ['OPTIONS', { options: [{ value: 'pro', label: 'Pro' }] }],
    ])('names %s when it differs', (problem, change) => {
      expect(customFieldUnificationProblem(local, orgPlan(change))).toBe(problem);
    });

    it('names TRUST for two CONTEXT fields of another trust', () => {
      const context = { key: 'companyId', type: 'NUMBER', fill: 'CONTEXT', source: 'STATIC', trust: 'PAGE', options: [] } as const;
      expect(customFieldUnificationProblem(context, orgPlan({ key: 'companyId', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', options: [] }))).toBe('TRUST');
    });

    it('does not compare options of a HOST SELECT, which come from the token', () => {
      const host = { ...local, source: 'HOST', options: [] } as const;
      expect(customFieldUnificationProblem(host, orgPlan({ source: 'HOST', options: [] }))).toBeUndefined();
    });
  });

  describe('startUnification', () => {
    it('marks the field as unifying into the organization field, recording nothing', () => {
      const { catalog, plan } = aProduct();
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      expect(catalog.field(plan)?.unifyingInto).toBe(ORG_PLAN);
      expect(catalog.toSnapshot().fields.find((f) => f.id === plan)).toMatchObject({ unifyingInto: ORG_PLAN, archived: false });
      expect(eventsOf(catalog)).toEqual([]);
    });

    it('is idempotent for the same organization field, and refused into another one', () => {
      const { catalog, plan } = aProduct();
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      expectErr(catalog.startUnification(plan, orgPlan({ id: ORG_OTHER }), ctx()), CustomFieldUnifyingError);
    });

    it('refuses a pair that does not meet the requirements, naming why', () => {
      const { catalog, plan } = aProduct();
      const error = expectErr(catalog.startUnification(plan, orgPlan({ options: [{ value: 'basic', label: 'Básico' }] }), ctx()), CustomFieldUnificationIneligibleError);
      expect(error.reason).toBe('OPTIONS');
      expect(catalog.field(plan)?.unifyingInto).toBeUndefined();
    });

    it('refuses an unknown field, an adopted one, an archived one and an organization field that is archived', () => {
      const { catalog, plan, detail } = aProduct();
      expectErr(catalog.startUnification('00000000-0000-7000-8000-0000000000ff', orgPlan(), ctx()), CustomFieldNotFoundError);
      expectErr(catalog.startUnification(plan, orgPlan({ archived: true }), ctx()), OrganizationCustomFieldArchivedError);
      expectOk(catalog.archiveField(detail, ctx()));
      expectErr(catalog.startUnification(detail, orgPlan({ key: 'detail', type: 'TEXT', options: [] }), ctx()), CustomFieldArchivedError);
      const adopted = expectOk(CustomFieldCatalog.open(PRODUCT));
      expectOk(adopted.adoptOrganizationField(orgPlan(), {}, ctx()));
      expectErr(adopted.startUnification(ORG_PLAN, orgPlan(), ctx()), CustomFieldSharedWithOrganizationError);
    });
  });

  describe('while it unifies (read only)', () => {
    it('refuses to change, archive or promote the field', () => {
      const { catalog, plan } = aProduct();
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      expectErr(catalog.changeField(plan, { ...LOCAL_PLAN, label: 'Otro' }, ctx()), CustomFieldUnifyingError);
      expectErr(catalog.archiveField(plan, ctx()), CustomFieldUnifyingError);
      expectErr(catalog.promoteToOrganization(plan, ctx()), CustomFieldUnifyingError);
      expect(eventsOf(catalog)).toEqual([]);
    });

    it('still lets the other fields change and the form be reordered', () => {
      const { catalog, plan, vip, detail } = aProduct();
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      expectOk(catalog.changeField(vip, { label: 'Cliente VIP' }, ctx()));
      expectOk(catalog.reorderFields([plan, vip, detail], ctx()));
    });
  });

  describe('releaseUnification', () => {
    it('makes the field the product\'s own and editable again, recording nothing, so it can be unified again; idempotent and only for that organization field', () => {
      const { catalog, plan } = aProduct();
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      catalog.releaseUnification(plan, ORG_OTHER);
      expect(catalog.field(plan)?.unifyingInto).toBe(ORG_PLAN);
      catalog.releaseUnification(plan, ORG_PLAN.toUpperCase());
      catalog.releaseUnification(plan, ORG_PLAN);
      expect(catalog.field(plan)).toMatchObject({ archived: false, key: 'plan' });
      expect(catalog.field(plan)?.unifyingInto).toBeUndefined();
      expect(eventsOf(catalog)).toEqual([]);
      expectOk(catalog.changeField(plan, { label: 'Plan nuevo', options: LOCAL_PLAN.options }, ctx()));
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
    });
  });

  describe('completeUnification', () => {
    function unified() {
      const product = aProduct();
      expectOk(product.catalog.startUnification(product.plan, orgPlan(), ctx()));
      const outcome = expectOk(product.catalog.completeUnification(product.plan, orgPlan(), ctx(), [orgPlan()]));
      return { ...product, outcome };
    }

    it('archives the field with mergedInto and adopts the organization field in its place, with the product part it had', () => {
      const { catalog, plan, vip, detail } = unified();
      const fields = catalog.toSnapshot().fields;
      expect(fields.map((f) => f.id)).toEqual([vip, ORG_PLAN, detail, plan]);
      expect(fields[1]).toEqual({
        id: ORG_PLAN,
        scope: 'ORGANIZATION',
        key: 'Plan',
        type: 'SELECT',
        fill: 'MANUAL',
        source: 'STATIC',
        trust: null,
        defaultRule: 'REQUIRED',
        visibleToCustomer: true,
        sharedWithIntegrations: true,
        archived: false,
        condition: { fieldId: vip, values: ['true'], raiseTo: 'OPTIONAL' },
      });
      expect(fields[3]).toMatchObject({ id: plan, key: 'plan', archived: true, mergedInto: ORG_PLAN });
      expect(fields[3]).not.toHaveProperty('unifyingInto');
    });

    it('points every condition that named the field to the organization field, and counts them', () => {
      const { catalog, detail, outcome } = unified();
      expect(catalog.field(detail)?.condition).toEqual({ fieldId: ORG_PLAN, values: ['pro'], raiseTo: 'REQUIRED' });
      expect(outcome).toEqual({ conditions: 1 });
    });

    it('records the archive of the field and the adoption, with ids and the key only', () => {
      const { catalog, plan } = unified();
      expect(eventsOf(catalog)).toEqual([
        ['products.custom-field-archived', { productId: PRODUCT, fieldId: plan }],
        ['products.custom-field-adopted', { productId: PRODUCT, fieldId: ORG_PLAN, key: 'Plan' }],
      ]);
    });

    it('releases the key: the stored catalog with both entries loads, and the merged field reads with the name of the field it went into', () => {
      const { catalog, plan } = unified();
      const reloaded = CustomFieldCatalog.fromSnapshot(catalog.toSnapshot());
      expect(reloaded.field(plan, [orgPlan()])?.label).toBe('Plan contratado');
      expect(reloaded.field(ORG_PLAN, [orgPlan()])?.label).toBe('Plan contratado');
      expectErr(reloaded.addField({ key: 'PLAN', label: 'Plan', type: 'TEXT' }, ctx()), CustomFieldKeyTakenError);
    });

    it.each([
      ['an option the field has is gone from the organization field', { options: [{ value: 'basic', label: 'Básico' }] }, 'OPTIONS'],
      ['the organization field is of another fill', { fill: 'SUGGESTED' as const }, 'FILL'],
    ])('checks the pair again at the switch and refuses, changing nothing, when %s', (_name, change, reason) => {
      const { catalog, plan } = aProduct();
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      const before = catalog.toSnapshot();
      expect(expectErr(catalog.completeUnification(plan, orgPlan(change), ctx(), [orgPlan(change)]), CustomFieldUnificationIneligibleError).reason).toBe(reason);
      expect(catalog.toSnapshot()).toEqual(before);
      expect(eventsOf(catalog)).toEqual([]);
    });

    it('is idempotent once done, and refused for a field that is not unifying into it', () => {
      const { catalog, plan } = unified();
      forget(catalog);
      expect(expectOk(catalog.completeUnification(plan, orgPlan(), ctx(), [orgPlan()]))).toEqual({ conditions: 0 });
      expect(eventsOf(catalog)).toEqual([]);
      const { catalog: other, plan: otherPlan } = aProduct();
      expectErr(other.completeUnification(otherPlan, orgPlan(), ctx(), [orgPlan()]), CustomFieldUnificationNotFoundError);
    });

    it('never restores the merged field', () => {
      const { catalog, plan } = unified();
      expectErr(catalog.restoreField(plan, ctx(), [orgPlan()]), CustomFieldSharedWithOrganizationError);
    });

    it('works at the limit of active fields: the adopted entry takes the place of the field it replaces', () => {
      const { catalog, plan } = aProduct();
      for (let i = catalog.fields().filter((f) => !f.archived).length; i < MAX_ACTIVE_CUSTOM_FIELDS; i += 1) expectOk(catalog.addField({ key: `extra${i}`, label: 'Extra', type: 'TEXT' }, ctx()));
      expectOk(catalog.startUnification(plan, orgPlan(), ctx()));
      expectOk(catalog.completeUnification(plan, orgPlan(), ctx(), [orgPlan()]));
      expect(catalog.fields([orgPlan()]).filter((f) => !f.archived)).toHaveLength(MAX_ACTIVE_CUSTOM_FIELDS);
    });
  });

  describe('stored catalogs', () => {
    const base = (): CustomFieldCatalogSnapshot => aProduct().catalog.toSnapshot();

    it.each([
      ['a merged field that is active', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => (f.key === 'plan' ? { ...f, mergedInto: ORG_PLAN } : f)) })],
      ['a merged field whose adopted entry is missing', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => (f.key === 'plan' ? { ...f, archived: true, mergedInto: ORG_PLAN, condition: null } : f.key === 'detail' ? { ...f, condition: null } : f)) })],
      ['an archived field that is unifying', (s: CustomFieldCatalogSnapshot) => ({ ...s, fields: s.fields.map((f) => (f.key === 'detail' ? { ...f, archived: true, unifyingInto: ORG_PLAN } : f)) })],
    ])('refuse %s', (_name, broken) => {
      expect(() => CustomFieldCatalog.fromSnapshot(broken(base()))).toThrow(/invariants/);
    });
  });
});
