import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { CannedResponseNameTakenError } from '../../../domain/canned-response.errors.js';
import { CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_CREATED, CANNED_RESPONSE_DELETED, CannedResponse, cannedResponseTitleKey } from '../../../domain/canned-response.js';
import type { CannedResponseOwner, CreateCannedResponseInput } from '../../../domain/canned-response.js';
import type { CannedResponseRepository } from '../../../domain/canned-response.repository.js';

export interface CannedResponseRepositoryWorld {
  readonly repository: CannedResponseRepository;
  reset(): Promise<void>;
  /** The events written with the replies, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';

const TEAM_OWNER: CannedResponseOwner = { scope: 'TEAM', teamId: TEAM };

/** The suite both the in-memory and the Mongo quick reply repository must pass (ADR-0080 §6, §8). */
export function cannedResponseRepositoryContract(make: () => Promise<CannedResponseRepositoryWorld>): void {
  let world: CannedResponseRepositoryWorld;
  const clock = new FakeClock(new Date('2026-10-22T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [TEAM] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const reply = (overrides: Partial<CreateCannedResponseInput> = {}): CannedResponse =>
    expectOk(CannedResponse.create({ productId: PRODUCT, owner: TEAM_OWNER, usage: 'ANY', title: 'Reembolso', shortcut: 'reembolso', topicIds: [TOPIC], text: 'Hola {{contact.firstName}}', ...overrides }, ctx()));
  const stored = async (overrides: Partial<CreateCannedResponseInput> = {}): Promise<CannedResponse> => {
    const created = reply(overrides);
    expectOk(await world.repository.save(created));
    return (await world.repository.findById(created.id)).unwrap();
  };

  it('stores a new reply with its event and reads it back', async () => {
    const created = reply();
    expectOk(await world.repository.save(created));
    const loaded = await world.repository.findById(created.id);
    expect(loaded.unwrap().toSnapshot()).toEqual({ ...created.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: CANNED_RESPONSE_CREATED, payload: { cannedResponseId: created.id, productId: PRODUCT, scope: 'TEAM', teamId: TEAM } }]);
  });

  it.each<[string, CannedResponseOwner]>([
    ['a product reply', { scope: 'PRODUCT' }],
    ['a personal reply', { scope: 'PERSONAL', agentId: ADA }],
  ])('keeps the owner of %s', async (_, owner) => {
    const loaded = await stored({ owner });
    expect(loaded.owner).toEqual(owner);
  });

  it('keeps the ids and sizes of its own files in the order they were added (ADR-0080 §7)', async () => {
    const loaded = await stored();
    const files = [{ id: '00000000-0000-7000-8000-000000000102', size: 2048 }, { id: '00000000-0000-7000-8000-000000000101', size: 10 }];
    for (const file of files) expectOk(loaded.attach(file, { maxFiles: 10, maxTotalBytes: 18 * 1024 * 1024 }, ctx()));
    expectOk(await world.repository.save(loaded));
    expect((await world.repository.findById(loaded.id)).unwrap().toSnapshot().attachments).toEqual(files);
  });

  it('finds a reply by any letter case of its id, and nothing for a value that is not an id', async () => {
    const loaded = await stored();
    expect((await world.repository.findById(loaded.id.toUpperCase())).isSome()).toBe(true);
    expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
    expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
  });

  it('refuses a stale write and writes nothing', async () => {
    const loaded = await stored();
    const first = (await world.repository.findById(loaded.id)).unwrap();
    const second = (await world.repository.findById(loaded.id)).unwrap();
    expectOk(first.archive(ctx()));
    expectOk(await world.repository.save(first));
    expectOk(second.update({ usage: 'ANY', title: 'Otro', shortcut: null, topicIds: [], text: 'x' }, ctx()));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await world.repository.findById(loaded.id)).unwrap().toSnapshot()).toMatchObject({ title: 'Reembolso', status: 'ARCHIVED', version: 2 });
  });

  it('refuses a second active reply of the same owner with the same title, letter case aside', async () => {
    await stored({ title: 'Reembolso', shortcut: null });
    expectErr(await world.repository.save(reply({ title: 'REEMBOLSO', shortcut: null })), CannedResponseNameTakenError);
    expect(await world.repository.countByOwner({ productId: PRODUCT, owner: TEAM_OWNER })).toBe(1);
  });

  it('refuses a second active reply of the same owner with the same shortcut', async () => {
    await stored({ title: 'Uno', shortcut: 'reembolso' });
    const error = expectErr(await world.repository.save(reply({ title: 'Dos', shortcut: 'reembolso' })), CannedResponseNameTakenError);
    expect(error.field).toBe('shortcut');
  });

  it('lets several replies of one owner go without a shortcut', async () => {
    await stored({ title: 'Uno', shortcut: null });
    expectOk(await world.repository.save(reply({ title: 'Dos', shortcut: null })));
  });

  it('lets the same title and shortcut live under other owners, scopes and products', async () => {
    await stored();
    for (const overrides of [
      { owner: { scope: 'TEAM', teamId: OTHER_TEAM } },
      { owner: { scope: 'PRODUCT' } },
      { owner: { scope: 'PERSONAL', agentId: ADA } },
      { owner: { scope: 'PERSONAL', agentId: GRACE } },
      { productId: OTHER_PRODUCT },
    ] satisfies Partial<CreateCannedResponseInput>[]) {
      expectOk(await world.repository.save(reply(overrides)));
    }
  });

  it('frees the title and shortcut of an archived reply, and refuses to restore it while another active reply holds them', async () => {
    const archived = await stored();
    expectOk(archived.archive(ctx()));
    expectOk(await world.repository.save(archived));
    await stored();
    const again = (await world.repository.findById(archived.id)).unwrap();
    expectOk(again.restore(ctx()));
    expectErr(await world.repository.save(again), CannedResponseNameTakenError);
    expect((await world.repository.findById(archived.id)).unwrap().isArchived).toBe(true);
  });

  it('tells which name an active reply of the owner holds, leaving the reply being edited out', async () => {
    const held = await stored({ title: 'Reembolso', shortcut: 'reembolso' });
    const key = { productId: PRODUCT, owner: TEAM_OWNER };
    expect((await world.repository.findNameConflict(key, { titleKey: cannedResponseTitleKey(' reembolso '), shortcut: null })).unwrap()).toBe('title');
    expect((await world.repository.findNameConflict(key, { titleKey: 'otro', shortcut: 'reembolso' })).unwrap()).toBe('shortcut');
    expect((await world.repository.findNameConflict(key, { titleKey: 'reembolso', shortcut: 'reembolso', exceptId: held.id })).isNone()).toBe(true);
    expect((await world.repository.findNameConflict({ productId: PRODUCT, owner: { scope: 'PRODUCT' } }, { titleKey: 'reembolso', shortcut: 'reembolso' })).isNone()).toBe(true);
    expectOk(held.archive(ctx()));
    expectOk(await world.repository.save(held));
    expect((await world.repository.findNameConflict(key, { titleKey: 'reembolso', shortcut: 'reembolso' })).isNone()).toBe(true);
  });

  it('counts the replies of an owner, archived ones included', async () => {
    await stored({ title: 'Uno', shortcut: null });
    const archived = await stored({ title: 'Dos', shortcut: null });
    expectOk(archived.archive(ctx()));
    expectOk(await world.repository.save(archived));
    await stored({ title: 'Tres', shortcut: null, owner: { scope: 'TEAM', teamId: OTHER_TEAM } });
    await stored({ title: 'Cuatro', shortcut: null, owner: { scope: 'PERSONAL', agentId: ADA } });
    expect(await world.repository.countByOwner({ productId: PRODUCT, owner: TEAM_OWNER })).toBe(2);
    expect(await world.repository.countByOwner({ productId: PRODUCT, owner: { scope: 'PERSONAL', agentId: ADA } })).toBe(1);
    expect(await world.repository.countByOwner({ productId: OTHER_PRODUCT, owner: { scope: 'PERSONAL', agentId: ADA } })).toBe(0);
  });

  it('removes a deleted reply with its event, and frees its names', async () => {
    const loaded = await stored();
    expectOk(loaded.archive(ctx()));
    expectOk(await world.repository.save(loaded));
    const archived = (await world.repository.findById(loaded.id)).unwrap();
    expectOk(archived.delete(ctx()));
    expectOk(await world.repository.save(archived));
    expect((await world.repository.findById(loaded.id)).isNone()).toBe(true);
    expect(await world.repository.countByOwner({ productId: PRODUCT, owner: TEAM_OWNER })).toBe(0);
    expect((await world.events()).map((event) => event.type)).toEqual([CANNED_RESPONSE_CREATED, CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_DELETED]);
  });

  it('refuses to delete a stale reply and keeps it', async () => {
    const loaded = await stored({ owner: { scope: 'PERSONAL', agentId: ADA } });
    const first = (await world.repository.findById(loaded.id)).unwrap();
    expectOk(loaded.archive(ctx()));
    expectOk(await world.repository.save(loaded));
    expectOk(first.delete(ctx()));
    expectErr(await world.repository.save(first), ConcurrencyError);
    expect((await world.repository.findById(loaded.id)).isSome()).toBe(true);
  });

  it('lists the replies of the owners asked for in one product, archived ones only on request', async () => {
    const team = await stored({ title: 'Equipo', shortcut: null });
    const archived = await stored({ title: 'Archivada', shortcut: null });
    expectOk(archived.archive(ctx()));
    expectOk(await world.repository.save(archived));
    const product = await stored({ title: 'Producto', shortcut: null, owner: { scope: 'PRODUCT' } });
    const mine = await stored({ title: 'Mía', shortcut: null, owner: { scope: 'PERSONAL', agentId: ADA } });
    await stored({ title: 'Ajena', shortcut: null, owner: { scope: 'PERSONAL', agentId: GRACE } });
    await stored({ title: 'Otro equipo', shortcut: null, owner: { scope: 'TEAM', teamId: OTHER_TEAM } });
    await stored({ title: 'Otro producto', shortcut: null, productId: OTHER_PRODUCT, owner: { scope: 'PRODUCT' } });
    const owners: CannedResponseOwner[] = [{ scope: 'PRODUCT' }, TEAM_OWNER, { scope: 'PERSONAL', agentId: ADA }];
    const ids = async (includeArchived: boolean) => (await world.repository.listByOwners(PRODUCT, owners, { includeArchived })).map((r) => r.id).sort();
    expect(await ids(false)).toEqual([team.id, product.id, mine.id].sort());
    expect(await ids(true)).toEqual([team.id, archived.id, product.id, mine.id].sort());
    expect((await world.repository.listByOwners(PRODUCT, [TEAM_OWNER], { includeArchived: false }))[0]?.toSnapshot()).toEqual(team.toSnapshot());
    expect(await world.repository.listByOwners(PRODUCT, [], { includeArchived: true })).toEqual([]);
    expect(await world.repository.listByOwners('not-an-id', owners, { includeArchived: true })).toEqual([]);
  });

  it('never reads, counts or deletes the replies of another organization', async () => {
    const loaded = await stored();
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findById(loaded.id)).isNone()).toBe(true);
      expect(await world.repository.countByOwner({ productId: PRODUCT, owner: TEAM_OWNER })).toBe(0);
      expect(await world.repository.listByOwners(PRODUCT, [TEAM_OWNER], { includeArchived: true })).toEqual([]);
      expect((await world.repository.findNameConflict({ productId: PRODUCT, owner: TEAM_OWNER }, { titleKey: 'reembolso', shortcut: 'reembolso' })).isNone()).toBe(true);
      expectOk(await world.repository.save(reply()));
    });
    expect(await world.repository.countByOwner({ productId: PRODUCT, owner: TEAM_OWNER })).toBe(1);
  });
}
