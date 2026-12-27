import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { BulletinReader } from '../../../application/ports/bulletin.reader.js';
import { Bulletin } from '../../../domain/bulletin.js';
import type { BulletinRepository } from '../../../domain/bulletin.repository.js';
import type { Schedule } from '../../../domain/schedule.js';

export interface BulletinStoreHarness {
  readonly store: BulletinRepository & BulletinReader;
  readonly reset: () => Promise<void>;
  readonly events: () => Promise<string[]>;
}

const LOGIN = '019a0000-0000-7000-8000-0000000000c1';
const NOTHING = '019a0000-0000-7000-8000-0000000000c9';
const NORTH = '019a0000-0000-7000-8000-0000000000e1';
const HOUR = 3_600_000;

export function bulletinStoreContract(make: () => Promise<BulletinStoreHarness>): void {
  const clock = new FakeClock();
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] };
  const ctx = () => contexts.create({ actor });
  const known = { component: () => true, company: () => true };
  const audience = { kind: 'SOME', companyIds: [NORTH] } as const;
  const drafted = (text = 'Estamos revisando.') => Bulletin.draft({ kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId: LOGIN, impact: 'DOWN' }], audience: text === '' ? { kind: 'ALL' } : audience, startedAt: null, stage: 'INVESTIGATING', text }, known, ctx()).unwrap();
  const published = () => {
    const bulletin = drafted();
    bulletin.publish(known.component, ctx()).unwrap();
    return bulletin;
  };
  const resolved = () => {
    const bulletin = published();
    bulletin.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()).unwrap();
    return bulletin;
  };
  const discarded = () => {
    const bulletin = drafted();
    bulletin.discard(ctx()).unwrap();
    return bulletin;
  };
  const prepared = (...componentIds: string[]) => Bulletin.prepare({ componentIds, nameOf: () => 'Ingreso', startedAt: clock.now() }, ctx());
  const later = (hours: number) => new Date(clock.now().getTime() + hours * HOUR);
  const maintenance = (schedule: Schedule = { startsAt: later(24), endsAt: later(25), visibleFrom: later(12) }) =>
    Bulletin.draft({ kind: 'MAINTENANCE', title: 'Mantención de documentos', components: [{ componentId: LOGIN }], audience, schedule, text: 'Vamos a ampliar el espacio.' }, known, ctx()).unwrap();
  const fresh = async () => {
    const h = await make();
    await h.reset();
    return h;
  };

  it('reads back what it keeps, one version on, whatever its state, and answers None for an unknown id', async () => {
    const { store, events } = await fresh();
    for (const bulletin of [drafted(''), published(), resolved(), discarded(), prepared(), prepared(LOGIN)]) {
      const snapshot = bulletin.toSnapshot();
      expect((await store.save(bulletin)).isOk()).toBe(true);
      expect((await store.findById(bulletin.id)).unwrap().toSnapshot()).toEqual({ ...snapshot, version: 1 });
    }
    expect(await events()).toEqual(['bulletins.bulletin-published', 'bulletins.bulletin-published', 'bulletins.bulletin-updated', 'bulletins.bulletin-closed']);
    expect((await store.findById(NOTHING)).isNone()).toBe(true);
  });

  it('reads back a maintenance with the hours it says, a draft without them and one told', async () => {
    const { store } = await fresh();
    const [sketch, told] = [maintenance({ startsAt: null, endsAt: null, visibleFrom: null }), maintenance()];
    told.publish(known.component, ctx()).unwrap();
    told.post({ stage: 'IN_PROGRESS', text: 'Empezamos.' }, ctx()).unwrap();
    for (const bulletin of [sketch, told]) {
      const snapshot = bulletin.toSnapshot();
      await store.save(bulletin);
      expect((await store.findById(bulletin.id)).unwrap().toSnapshot()).toEqual({ ...snapshot, version: 1 });
    }
    expect((await store.open())[0]).toMatchObject({ kind: 'MAINTENANCE', schedule: { startsAt: later(24), endsAt: later(25), visibleFrom: later(12) }, updates: [{ stage: 'IN_PROGRESS' }] });
  });

  it('keeps how many customers it happened to once who they were is forgotten', async () => {
    const { store } = await fresh();
    const [forgotten, recent] = [resolved(), resolved()];
    forgotten.keepAffected(23);
    for (const bulletin of [forgotten, recent]) (await store.save(bulletin)).unwrap();
    expect((await store.findById(forgotten.id)).unwrap().toSnapshot().affectedTotal).toBe(23);
    expect((await store.pastPage('CLOSED', { limit: 2 })).map(({ affectedTotal }) => affectedTotal)).toEqual([null, 23]);
  });

  it('refuses a stale write, writing nothing: a draft published meanwhile is not discarded', async () => {
    const { store, events } = await fresh();
    const bulletin = drafted();
    await store.save(bulletin);
    const [first, second] = [(await store.findById(bulletin.id)).unwrap(), (await store.findById(bulletin.id)).unwrap()];
    first.publish(known.component, ctx()).unwrap();
    second.discard(ctx()).unwrap();
    expect((await store.save(first)).isOk()).toBe(true);
    expect((await store.save(second)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect(await events()).toEqual(['bulletins.bulletin-published']);
    expect((await store.open()).map((b) => b.id)).toEqual([bulletin.id]);
  });

  it('keeps a discarded draft in the history, apart from the drafts and from what was published', async () => {
    const { store, events } = await fresh();
    const bulletin = drafted();
    await store.save(bulletin);
    const read = (await store.findById(bulletin.id)).unwrap();
    read.discard(ctx()).unwrap();
    (await store.save(read)).unwrap();
    expect([await store.drafts(), await store.countDrafts(), await store.open(), await store.pastPage('CLOSED', { limit: 5 }), await store.countPast('CLOSED')]).toEqual([[], 0, [], [], 0]);
    expect(await store.pastPage('DISCARDED', { limit: 5 })).toEqual([{ ...read.toSnapshot(), version: 2 }]);
    expect([await store.countPast('DISCARDED'), await store.names(LOGIN), await events()]).toEqual([1, true, []]); // it has history: its component is archived, never deleted
  });

  it('tells the drafts, the open, the closed and the discarded apart, newest first', async () => {
    const { store } = await fresh();
    const [d1, d2, o1, o2, c1, x1] = [drafted(), drafted(), published(), published(), resolved(), discarded()];
    clock.advance({ seconds: (2 * HOUR) / 1000 });
    const [c2, x2, c3, x3] = [resolved(), discarded(), resolved(), discarded()];
    for (const bulletin of [d1, d2, o1, o2, c1, x1, c2, x2, c3, x3]) await store.save(bulletin);
    const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
    expect([ids(await store.drafts()), ids(await store.open())]).toEqual([[d2.id, d1.id], [o2.id, o1.id]]);
    expect(ids(await store.closedSince(new Date(clock.now().getTime() - HOUR)))).toEqual([c3.id, c2.id]);
    for (const [state, newest, middle, oldest] of [['CLOSED', c3, c2, c1], ['DISCARDED', x3, x2, x1]] as const) {
      expect(ids(await store.pastPage(state, { limit: 2 }))).toEqual([newest.id, middle.id]);
      expect(ids(await store.pastPage(state, { limit: 2, after: middle.id }))).toEqual([oldest.id]);
      expect(await store.countPast(state)).toBe(3);
    }
    expect([await store.names(LOGIN), await store.names(NOTHING)]).toEqual([true, false]);
  });

  it('brings every open bulletin and every draft, however many: none is left out in silence', async () => {
    const { store } = await fresh();
    const [open, drafts] = [Array.from({ length: 101 }, published), Array.from({ length: 101 }, () => drafted())];
    for (const bulletin of [...open, ...drafts]) await store.save(bulletin);
    expect([(await store.open()).length, (await store.openInFull()).length, (await store.drafts()).length, await store.countDrafts()]).toEqual([101, 101, 101, 101]);
  });

  it('brings only the last update of each one in the lists, and all of them for the customers', async () => {
    const { store } = await fresh();
    const [draft, open, closed] = [drafted(), published(), resolved()];
    open.post({ stage: 'IDENTIFIED', text: 'Encontramos la causa.' }, ctx()).unwrap();
    const kept = [draft, open, closed].map((bulletin) => ({ ...bulletin.toSnapshot(), version: 1 }));
    for (const bulletin of [draft, open, closed]) await store.save(bulletin);
    const listed = kept.map((snapshot) => ({ ...snapshot, updates: snapshot.updates.slice(-1) }));
    expect([await store.drafts(), await store.open(), await store.pastPage('CLOSED', { limit: 5 })]).toEqual([[listed[0]], [listed[1]], [listed[2]]]);
    expect([await store.openInFull(), await store.closedSince(new Date(0))]).toEqual([[kept[1]], [kept[2]]]);
  });

  it('keeps the bulletins of each organization out of the other’s sight', async () => {
    const { store } = await fresh();
    for (const bulletin of [drafted(), resolved(), discarded()]) await store.save(bulletin);
    const open = published();
    await store.save(open);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await store.findById(open.id)).isNone()).toBe(true);
      expect([await store.open(), await store.openInFull(), await store.drafts(), await store.closedSince(new Date(0)), await store.pastPage('CLOSED', { limit: 5 }), await store.pastPage('DISCARDED', { limit: 5 })]).toEqual([[], [], [], [], [], []]);
      expect([await store.countDrafts(), await store.countPast('CLOSED'), await store.countPast('DISCARDED'), await store.names(LOGIN)]).toEqual([0, 0, 0, false]);
    });
  });
}
