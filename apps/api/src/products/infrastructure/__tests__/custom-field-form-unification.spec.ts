import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { OrganizationCustomFieldCatalog } from '../../domain/organization-custom-field-catalog.js';
import { customFieldFormOf } from '../ticketing-directories.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/**
 * ADR-0120 §5 «Unificar»: the form names, for each field, the fields unified with it, so an edit finds a ticket's value under the other id (rewritten already, or not
 * yet) and only there: ticketing never takes a value of the same key under any other id.
 */
describe('the custom field form during and after a unification (ADR-0120 §5)', () => {
  function aUnifyingProduct() {
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const org = expectOk(organization.addField({ key: 'Plan', label: 'Plan', type: 'TEXT' }, ctx()));
    const target = organization.field(org) as never;
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    const local = expectOk(catalog.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx()));
    const notes = expectOk(catalog.addField({ key: 'notes', label: 'Notas', type: 'TEXT' }, ctx()));
    expectOk(catalog.startUnification(local, target, ctx()));
    return { catalog, organization, org, local, notes, target };
  }
  const formOf = (catalog: CustomFieldCatalog, organization: OrganizationCustomFieldCatalog) =>
    customFieldFormOf(catalog.fields(organization.fields()), [], { topicId: null, values: {}, hostOptions: 'LABELLED' }).fields;

  it('names the organization field as unified with the product field while it unifies, and nothing for the other fields', () => {
    const { catalog, organization, org, local, notes } = aUnifyingProduct();
    const fields = formOf(catalog, organization);
    expect(fields.find((f) => f.fieldId === local)?.unifiedFieldIds).toEqual([org]);
    expect(fields.find((f) => f.fieldId === notes)?.unifiedFieldIds).toBeUndefined();
  });

  it('names the merged product field as unified with the organization field once it is merged', () => {
    const { catalog, organization, org, local, target } = aUnifyingProduct();
    expectOk(catalog.completeUnification(local, target, ctx(), organization.fields()));
    const fields = formOf(catalog, organization);
    expect(fields.find((f) => f.fieldId === org)?.unifiedFieldIds).toEqual([local]);
    expect(fields.find((f) => f.fieldId === local)?.unifiedFieldIds).toBeUndefined();
  });
});
