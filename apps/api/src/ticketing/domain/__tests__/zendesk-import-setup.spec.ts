import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ZENDESK_IMPORT_FINISHED, ZENDESK_IMPORT_SETUP_CHANGED, ZendeskImportSetup } from '../zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../zendesk-import-setup.js';
import { InvalidZendeskImportSetupError } from '../zendesk-import.errors.js';

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '0192F0A0-0000-7000-8000-000000000001';
const TEAM = '0192f0a0-0000-7000-8000-000000000002';
const STATUS = '0192f0a0-0000-7000-8000-000000000003';

const clock = new FakeClock(new Date('2026-10-23T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } });
const mapping = (overrides: Partial<ZendeskImportMapping> = {}): ZendeskImportMapping => ({
  brands: { '3601': { productId: PRODUCT, mailboxAddress: ' support@acme.example ' } },
  groups: { '3701': TEAM },
  customStatuses: { '3801': STATUS },
  priorities: { urgent: 'HIGH' },
  ...overrides,
});

/** ADR-0079 §3, §7: the mapping of an organization as an aggregate, and the end of its migration. */
describe('ZendeskImportSetup', () => {
  it('keeps the mapping with canonical ids and a trimmed mailbox, recording ids and where it came from only', () => {
    const setup = expectOk(ZendeskImportSetup.define(mapping(), 'EDITOR', ctx()));

    expect(setup.toSnapshot()).toMatchObject({
      version: 0,
      mapping: { brands: { '3601': { productId: PRODUCT.toLowerCase(), mailboxAddress: 'support@acme.example' } }, groups: { '3701': TEAM }, customStatuses: { '3801': STATUS }, priorities: { urgent: 'HIGH' } },
      updatedBy: ADMIN,
      updatedAt: clock.now(),
      finishedAt: null,
    });
    expect(setup.isComplete).toBe(true);
    expect(setup.pullEvents().map((event) => [event.type, event.payload])).toEqual([[ZENDESK_IMPORT_SETUP_CHANGED, { setupId: setup.id, source: 'EDITOR' }]]);
  });

  it('is not complete without a brand', () => {
    expect(expectOk(ZendeskImportSetup.define(mapping({ brands: {} }), 'FILE', ctx())).isComplete).toBe(false);
  });

  it.each([
    ['a brand key that is not a Zendesk id', mapping({ brands: { abc: { productId: PRODUCT, mailboxAddress: 'a@b.example' } } }), 'brands'],
    ['a product that is not an id', mapping({ brands: { '1': { productId: 'acme', mailboxAddress: 'a@b.example' } } }), 'brands'],
    ['an empty mailbox', mapping({ brands: { '1': { productId: PRODUCT, mailboxAddress: '  ' } } }), 'brands'],
    ['a team that is not an id', mapping({ groups: { '1': 'tier-1' } }), 'groups'],
    ['a status key with a leading zero', mapping({ customStatuses: { '01': STATUS } }), 'customStatuses'],
    ['an unknown priority', mapping({ priorities: { critical: 'HIGH' } as never }), 'priorities'],
  ] as const)('refuses %s, naming the section only', (_, refused, section) => {
    const error = expectErr(ZendeskImportSetup.define(refused, 'EDITOR', ctx()), InvalidZendeskImportSetupError);
    expect(error.problemField).toEqual({ field: section });
  });

  it('replaces the whole mapping and finishes once; saving a finished setup opens it again', () => {
    const setup = expectOk(ZendeskImportSetup.define(mapping(), 'EDITOR', ctx()));
    setup.pullEvents();

    expectOk(setup.replace(mapping({ groups: {}, customStatuses: {} }), 'FILE', ctx()));
    expect(setup.mapping.groups).toEqual({});
    expect(setup.finish(ctx())).toBe(true);
    expect(setup.finish(ctx())).toBe(false);
    expect(setup.isFinished).toBe(true);
    expect(setup.pullEvents().map((event) => [event.type, event.payload])).toEqual([
      [ZENDESK_IMPORT_SETUP_CHANGED, { setupId: setup.id, source: 'FILE' }],
      [ZENDESK_IMPORT_FINISHED, { setupId: setup.id }],
    ]);

    expectOk(setup.replace(mapping(), 'EDITOR', ctx()));
    expect(setup.isFinished).toBe(false);
  });
});
