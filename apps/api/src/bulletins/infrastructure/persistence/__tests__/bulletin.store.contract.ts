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
    for (const bulletin of [drafted(''), published(), resolved()]) {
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
    expect((await store.closedPage({ limit: 2 })).map(({ affectedTotal }) => affectedTotal)).toEqual([null, 23]);
  });

  it('refuses a stale write and a stale discard, writing nothing', async () => {
    const { store, events } = await fresh();
    const bulletin = drafted();
    await store.save(bulletin);
    const [first, second] = [(await store.findById(bulletin.id)).unwrap(), (await store.findById(bulletin.id)).unwrap()];
    first.publish(known.component, ctx()).unwrap();
    second.publish(known.component, ctx()).unwrap();
    expect((await store.save(first)).isOk()).toBe(true);
    expect((await store.save(second)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await store.discard(second)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect(await events()).toEqual(['bulletins.bulletin-published']);
    expect((await store.open()).map((b) => b.id)).toEqual([bulletin.id]);
  });

  it('forgets a discarded draft', async () => {
    const { store } = await fresh();
    const bulletin = drafted();
    await store.save(bulletin);
    expect((await store.discard((await store.findById(bulletin.id)).unwrap())).isOk()).toBe(true);
    expect([(await store.findById(bulletin.id)).isNone(), await store.drafts(), await store.names(LOGIN)]).toEqual([true, [], false]);
  });

  it('tells the drafts, the open and the closed apart, newest first', async () => {
    const { store } = await fresh();
    const [d1, d2, o1, o2, c1] = [drafted(), drafted(), published(), published(), resolved()];
    clock.advance({ seconds: (2 * HOUR) / 1000 });
    const [c2, c3] = [resolved(), resolved()];
    for (const bulletin of [d1, d2, o1, o2, c1, c2, c3]) await store.save(bulletin);
    const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
    expect([ids(await store.drafts()), ids(await store.open())]).toEqual([[d2.id, d1.id], [o2.id, o1.id]]);
    expect(ids(await store.closedSince(new Date(clock.now().getTime() - HOUR)))).toEqual([c3.id, c2.id]);
    expect(ids(await store.closedPage({ limit: 2 }))).toEqual([c3.id, c2.id]);
    expect(ids(await store.closedPage({ limit: 2, after: c2.id }))).toEqual([c1.id]);
    expect(await store.countClosed()).toBe(3);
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
    expect([await store.drafts(), await store.open(), await store.closedPage({ limit: 5 })]).toEqual([[listed[0]], [listed[1]], [listed[2]]]);
    expect([await store.openInFull(), await store.closedSince(new Date(0))]).toEqual([[kept[1]], [kept[2]]]);
  });

  it('keeps the bulletins of each organization out of the other’s sight', async () => {
    const { store } = await fresh();
    const [draft, open, closed] = [drafted(), published(), resolved()];
    for (const bulletin of [draft, open, closed]) await store.save(bulletin);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await store.findById(open.id)).isNone()).toBe(true);
      expect([await store.open(), await store.openInFull(), await store.drafts(), await store.closedSince(new Date(0)), await store.closedPage({ limit: 5 })]).toEqual([[], [], [], [], []]);
      expect([await store.countDrafts(), await store.countClosed(), await store.names(LOGIN)]).toEqual([0, 0, false]);
    });
  });
}
