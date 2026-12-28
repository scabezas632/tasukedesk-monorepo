import { beforeEach, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { PortalReturn, PortalSession, PortalSessionStore } from '../../../application/ports/portal-session.store.js';

const NOW = new Date('2026-12-28T12:00:00.000Z');
const later = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);
const returned: PortalReturn = {
  codeHash: 'code-1',
  tokenKey: 'token-1',
  domain: 'academia.example.com',
  nonce: 'nonce-1',
  identity: 'print-1',
  customer: { externalUserId: 'user-1', email: 'ana@example.test', displayName: 'Ana Pérez', companyName: 'Constructora Norte', companyScope: true },
  returnedAt: NOW,
  expiresAt: later(120),
  rememberedUntil: later(305),
};
const session: PortalSession = {
  id: '00000000-0000-7000-8000-0000000000f1',
  secretHash: 'secret-1',
  domain: 'academia.example.com',
  identity: 'print-1',
  contactId: '00000000-0000-7000-8000-0000000000c1',
  ownerId: '00000000-0000-7000-8000-0000000000aa',
  followsCompanyId: '00000000-0000-7000-8000-0000000000d1',
  openedAt: NOW,
  expiresAt: later(28_800),
};

/** The suite the in-memory and the Mongo sessions of the portals must pass (ADR-0176 §4, §5). */
export function portalSessionStoreContract(make: () => Promise<PortalSessionStore>): void {
  let store: PortalSessionStore;
  beforeEach(async () => {
    store = await make();
  });
  const take = async (codeHash: string, now = NOW) => {
    const taken = await store.takeReturn(codeHash, now);
    return taken.isSome() ? taken.unwrap() : undefined;
  };

  it('gives what a code stands for once, whole', async () => {
    expect(await store.keepReturn(returned)).toBe(true);
    expect([await take('code-1'), await take('code-1'), await take('nada')]).toEqual([returned, undefined, undefined]);
  });

  it('keeps a customer without a company as they came', async () => {
    const alone = { ...returned, customer: { externalUserId: 'user-2', email: 'beto@example.test', displayName: 'Beto', companyScope: false } };
    await store.keepReturn(alone);
    expect(await take('code-1')).toEqual(alone);
  });

  it('gives one to one only, when several bring its code at once', async () => {
    await store.keepReturn(returned);
    const taken = await Promise.all(Array.from({ length: 5 }, () => take('code-1')));
    expect(taken.filter((one) => one !== undefined)).toHaveLength(1);
  });

  it('gives nothing once it expired', async () => {
    await store.keepReturn(returned);
    expect([await take('code-1', later(120)), await take('code-1', later(119))]).toEqual([undefined, returned]);
  });

  it('keeps a token once, taken or not, also when it is presented several times at once', async () => {
    const at = (codeHash: string) => store.keepReturn({ ...returned, codeHash });
    expect((await Promise.all(['a', 'b', 'c', 'd'].map(at))).filter(Boolean)).toHaveLength(1);
    for (const code of ['a', 'b', 'c', 'd']) await take(code);
    expect(await at('e')).toBe(false);
    expect(await store.keepReturn({ ...returned, codeHash: 'f', tokenKey: 'token-2' })).toBe(true);
  });

  it('finds a session by its secret and by its id until it is ended', async () => {
    await store.open(session);
    await store.open({ ...session, id: '00000000-0000-7000-8000-0000000000f2', secretHash: 'secret-2' });
    expect([(await store.bySecret('secret-1')).unwrap(), (await store.byId(session.id)).unwrap()]).toEqual([session, session]);
    expect([(await store.bySecret('nada')).isNone(), (await store.byId('nada')).isNone()]).toEqual([true, true]);
    for (let time = 0; time < 2; time += 1) await store.end('secret-1');
    expect([(await store.bySecret('secret-1')).isNone(), (await store.byId(session.id)).isNone(), (await store.bySecret('secret-2')).isSome()]).toEqual([true, true, true]);
  });

  it('ends those of a product, but the ones with the keys it has now', async () => {
    const others = [
      { ...session, id: '00000000-0000-7000-8000-0000000000f2', secretHash: 'secret-2', identity: 'print-2', followsCompanyId: null },
      { ...session, id: '00000000-0000-7000-8000-0000000000f3', secretHash: 'secret-3', ownerId: '00000000-0000-7000-8000-0000000000ab' },
    ];
    for (const one of [session, ...others]) await store.open(one);
    const left = async () => (await Promise.all(['secret-1', 'secret-2', 'secret-3'].map((secret) => store.bySecret(secret)))).map((found) => found.isSome());
    await inTenant(OTHER_TENANT_ID, () => store.endOf(session.ownerId, null));
    expect(await left()).toEqual([true, true, true]);
    await store.endOf(session.ownerId, 'print-2');
    expect([await left(), (await store.bySecret('secret-2')).unwrap()]).toEqual([[false, true, true], others[0]]);
    await store.endOf(session.ownerId, null);
    expect(await left()).toEqual([false, false, true]);
  });

  it('keeps those of each organization apart', async () => {
    await store.keepReturn(returned);
    await store.open(session);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect([await take('code-1'), (await store.bySecret('secret-1')).isNone(), (await store.byId(session.id)).isNone()]).toEqual([undefined, true, true]);
      await store.end('secret-1');
    });
    expect([(await store.bySecret('secret-1')).isSome(), await take('code-1')]).toEqual([true, returned]);
  });
}
