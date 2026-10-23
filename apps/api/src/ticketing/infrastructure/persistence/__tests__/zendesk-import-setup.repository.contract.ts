import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { ZENDESK_IMPORT_FINISHED, ZENDESK_IMPORT_SETUP_CHANGED, ZendeskImportSetup } from '../../../domain/zendesk-import-setup.js';
import type { ZendeskImportMapping } from '../../../domain/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../../../domain/zendesk-import-setup.repository.js';

export interface ZendeskImportSetupRepositoryWorld {
  readonly repository: ZendeskImportSetupRepository;
  reset(): Promise<void>;
  /** The events written with the setups, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const MAPPING: ZendeskImportMapping = {
  brands: { '3601': { productId: '0192f0a0-0000-7000-8000-000000000001', mailboxAddress: 'support@acme.example' }, '18446744073709551615': { productId: '0192f0a0-0000-7000-8000-000000000009', mailboxAddress: 'help@globex.example' } },
  groups: { '3701': '0192f0a0-0000-7000-8000-000000000002' },
  customStatuses: { '3801': '0192f0a0-0000-7000-8000-000000000003' },
  priorities: { low: 'NORMAL', urgent: 'HIGH' },
};

/** The suite both the in-memory and the Mongo setup repository must pass (ADR-0079 §3). */
export function zendeskImportSetupRepositoryContract(make: () => Promise<ZendeskImportSetupRepositoryWorld>): void {
  let world: ZendeskImportSetupRepositoryWorld;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-23T12:00:00.000Z')), new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] } }));
  const defined = (mapping: ZendeskImportMapping = MAPPING): ZendeskImportSetup => expectOk(ZendeskImportSetup.define(mapping, 'EDITOR', ctx()));
  const reload = async (): Promise<ZendeskImportSetup> => (await world.repository.find()).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None while the organization saved no mapping', async () => {
    expect((await world.repository.find()).isNone()).toBe(true);
  });

  it('stores a setup with its event and reads it back whole, 20-digit Zendesk ids included', async () => {
    const setup = defined();
    const expected = { ...setup.toSnapshot(), version: 1 };
    expectOk(await world.repository.save(setup));

    expect((await reload()).toSnapshot()).toEqual(expected);
    expect(await world.events()).toEqual([{ type: ZENDESK_IMPORT_SETUP_CHANGED, payload: { setupId: setup.id, source: 'EDITOR' } }]);
  });

  it('keeps an empty mapping and the end of the migration', async () => {
    expectOk(await world.repository.save(defined({ brands: {}, groups: {}, customStatuses: {}, priorities: {} })));
    const finished = await reload();
    finished.finish(ctx());
    expectOk(await world.repository.save(finished));

    const stored = (await reload()).toSnapshot();
    expect(stored).toMatchObject({ mapping: { brands: {}, groups: {}, customStatuses: {}, priorities: {} }, version: 2 });
    expect(stored.finishedAt).toEqual(new Date('2026-10-23T12:00:00.000Z'));
    expect((await world.events()).map((event) => event.type)).toEqual([ZENDESK_IMPORT_SETUP_CHANGED, ZENDESK_IMPORT_FINISHED]);
  });

  it('refuses a stale write and a second setup of the organization with ConcurrencyError, writing nothing', async () => {
    expectOk(await world.repository.save(defined()));
    const first = await reload();
    const second = await reload();
    expectOk(first.replace({ ...MAPPING, groups: {} }, 'FILE', ctx()));
    expectOk(await world.repository.save(first));

    expectOk(second.replace({ ...MAPPING, customStatuses: {} }, 'FILE', ctx()));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expectErr(await world.repository.save(defined()), ConcurrencyError);
    expect((await reload()).mapping.groups).toEqual({});
    expect(await world.events()).toHaveLength(2);
  });

  it('keeps each organization to its own setup (ADR-0030)', async () => {
    expectOk(await world.repository.save(defined()));

    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.find()).isNone()).toBe(true);
      expectOk(await world.repository.save(defined({ ...MAPPING, brands: {} })));
      expect((await reload()).isComplete).toBe(false);
    });
    expect((await reload()).isComplete).toBe(true);
  });
}
