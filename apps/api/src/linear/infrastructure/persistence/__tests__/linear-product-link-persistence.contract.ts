import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { LINEAR_PRODUCT_LINK_CHANGED, LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_UNLINKED, LinearProductLink } from '../../../domain/linear-product-link.js';
import type { LinearProductLinkSettings } from '../../../domain/linear-product-link.js';
import type { LinearProductLinkRepository } from '../../../domain/linear-product-link.repository.js';

export interface LinearProductLinkRepositoryWorld {
  readonly repository: LinearProductLinkRepository;
  reset(): Promise<void>;
  /** The events written with the links, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT_A = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT_B = '00000000-0000-7000-8000-0000000000a2';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';

const settings = (overrides: Partial<LinearProductLinkSettings> = {}): LinearProductLinkSettings => ({
  workspaceId: 'org-1',
  team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
  project: { id: 'project-1', name: 'Platform' },
  commentMode: 'PUBLIC_REPLY',
  content: { publicMessages: true, internalNotes: false },
  statusesFromLinear: [{ linearStateId: 'state-done', statusId: SOLVED }],
  statusesToLinear: [
    { statusId: OPEN, linearStateId: 'state-started' },
    { statusId: SOLVED, linearStateId: 'state-done' },
  ],
  ...overrides,
});

/** The suite both the in-memory and the Mongo product link repository must pass (ADR-0124 §1). */
export function linearProductLinkRepositoryContract(make: () => Promise<LinearProductLinkRepositoryWorld>): void {
  let world: LinearProductLinkRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT_A, role: 'PRODUCT_ADMIN' }], teamIds: [] } }));
  const linked = (productId = PRODUCT_A, overrides?: Partial<LinearProductLinkSettings>): LinearProductLink => expectOk(LinearProductLink.link(productId, settings(overrides), ctx()));
  const reload = async (productId = PRODUCT_A): Promise<LinearProductLink> => (await world.repository.findByProduct(productId)).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None for a product without a link', async () => {
    expect((await world.repository.findByProduct(PRODUCT_A)).isNone()).toBe(true);
  });

  it('stores a link with its event and reads it back whole', async () => {
    const link = linked();
    const expected = { ...link.toSnapshot(), version: 1 };
    expectOk(await world.repository.save(link));

    expect((await reload()).toSnapshot()).toEqual(expected);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED]);
  });

  it('keeps a link without a project and with empty tables', async () => {
    expectOk(await world.repository.save(linked(PRODUCT_A, { project: null, statusesFromLinear: [], statusesToLinear: [] })));

    expect((await reload()).settings).toMatchObject({ project: null, statusesFromLinear: [], statusesToLinear: [] });
  });

  it('keeps a change, and refuses a write of a stale version', async () => {
    expectOk(await world.repository.save(linked()));
    const first = await reload();
    const second = await reload();
    expectOk(first.change(settings({ commentMode: 'INTERNAL_NOTE' }), ctx()));
    expectOk(await world.repository.save(first));

    expectOk(second.change(settings({ content: { publicMessages: false, internalNotes: true } }), ctx()));
    expectErr(await world.repository.save(second), ConcurrencyError);

    const stored = await reload();
    expect(stored.settings.commentMode).toBe('INTERNAL_NOTE');
    expect(stored.toSnapshot().version).toBe(2);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_LINK_CHANGED]);
  });

  it('refuses a second link of the same product, and keeps each product its own', async () => {
    expectOk(await world.repository.save(linked()));

    expectErr(await world.repository.save(linked()), ConcurrencyError);
    expectOk(await world.repository.save(linked(PRODUCT_B, { team: { id: 'team-2', name: 'Design', key: 'DES' } })));

    expect((await reload(PRODUCT_A)).settings.team.id).toBe('team-1');
    expect((await reload(PRODUCT_B)).settings.team.id).toBe('team-2');
  });

  it('deletes a link with its event, conditional on its version', async () => {
    expectOk(await world.repository.save(linked()));
    const stale = await reload();
    const fresh = await reload();
    expectOk(fresh.change(settings({ commentMode: 'INTERNAL_NOTE' }), ctx()));
    expectOk(await world.repository.save(fresh));

    stale.unlink(ctx());
    expectErr(await world.repository.delete(stale), ConcurrencyError);
    const current = await reload();
    current.unlink(ctx());
    expectOk(await world.repository.delete(current));

    expect((await world.repository.findByProduct(PRODUCT_A)).isNone()).toBe(true);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_LINK_CHANGED, LINEAR_PRODUCT_UNLINKED]);
  });

  it('refuses to delete a link that was not unlinked, since its event would be missing', async () => {
    expectOk(await world.repository.save(linked()));

    await expect(world.repository.delete(await reload())).rejects.toThrow(/unlinking event/);
    expect((await world.repository.findByProduct(PRODUCT_A)).isSome()).toBe(true);
  });

  it('finds a link by its product id in any letter case, and none for a value that is no id', async () => {
    expectOk(await world.repository.save(linked()));

    expect((await world.repository.findByProduct(PRODUCT_A.toUpperCase())).isSome()).toBe(true);
    expect((await world.repository.findByProduct('not-an-id')).isNone()).toBe(true);
  });

  it("lists the organization's links, each product once, and none of another organization", async () => {
    expect(await world.repository.list()).toEqual([]);
    expectOk(await world.repository.save(linked()));
    expectOk(await world.repository.save(linked(PRODUCT_B, { team: { id: 'team-2', name: 'Design', key: 'DES' } })));
    await inTenant(OTHER_TENANT_ID, async () => {
      expectOk(await world.repository.save(linked()));
    });

    const listed = await world.repository.list();
    expect(listed.map((link) => link.productId).sort()).toEqual([PRODUCT_A, PRODUCT_B].sort());
    expect(listed.find((link) => link.productId === PRODUCT_B)?.settings.team.id).toBe('team-2');
  });

  it("never reads or writes another organization's link", async () => {
    expectOk(await world.repository.save(linked()));

    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findByProduct(PRODUCT_A)).isNone()).toBe(true);
      expectOk(await world.repository.save(linked()));
    });
    expect((await reload()).settings.team.id).toBe('team-1');
  });
}
