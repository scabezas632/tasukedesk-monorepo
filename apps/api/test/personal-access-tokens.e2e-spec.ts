import { adminPersonalAccessTokenListSchema, myPersonalAccessTokenListSchema, personalAccessTokenCreatedSchema, personalAccessTokensSettingSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const DAY = 86_400_000;

/**
 * The personal access tokens through the real app (ADR-0131 §4, §8): the organization switch, an agent's own tokens, the administrator's view of every token, and what a
 * token can never do. The plaintext (`tsp_<prefix>_<secret>`) exists ONLY in the creation response.
 */
describe('personal access tokens through the app: /v1/me/personal-access-tokens and /v1/personal-access-tokens', () => {
  const w = ticketingWorld();
  let owner: Headers; // the organization's administrator, signed in through the panel
  const logs = captureLogs();

  beforeEach(async () => {
    await Promise.all(['personal_access_tokens', 'integration_settings'].map((name) => w.connection.collection(name).deleteMany({})));
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
    await w.dispatcher.drain();
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const bearer = (token: string): Headers => ({ Authorization: `Bearer ${token}` });
  const setSwitch = (who: Headers, enabled: boolean) => w.as(w.http.put('/v1/personal-access-tokens-setting'), who).send({ enabled });
  const create = (who: Headers, body: unknown) => w.as(w.http.post('/v1/me/personal-access-tokens'), who).send(body as object);
  const listOwn = (who: Headers, query = '') => w.as(w.http.get(`/v1/me/personal-access-tokens${query}`), who);
  const revokeOwn = (who: Headers, id: string) => w.as(w.http.post(`/v1/me/personal-access-tokens/${id}/revocation`), who);
  const listAll = (who: Headers, query = '') => w.as(w.http.get(`/v1/personal-access-tokens${query}`), who);
  const revokeAny = (who: Headers, id: string) => w.as(w.http.post(`/v1/personal-access-tokens/${id}/revocation`), who);
  const created = async (who: Headers, body: Record<string, unknown> = { name: 'ci' }): Promise<{ id: string; token: string; prefix: string; expiresAt: string | null }> => {
    const res = await create(who, body).expect(201);
    return personalAccessTokenCreatedSchema.parse(res.body);
  };
  const stored = (id: string) => w.connection.collection('personal_access_tokens').findOne({ _id: toBinary(id) });
  const enable = async (): Promise<void> => void (await setSwitch(owner, true).expect(200));
  const adaAndBobInBoth = async (): Promise<void> => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'AGENT' }));
  };
  /** An agent route: the token acts as the agent, with the products it has now. */
  const whoAmI = (token: string) => w.http.get('/v1/me').set(bearer(token));

  describe('the organization switch: /v1/personal-access-tokens-setting', () => {
    it('is off by default: an agent cannot create, and its list says tokens are not enabled', async () => {
      const refused = await create(w.agent(w.ada), { name: 'ci' }).expect(409);
      expect(w.problem(refused)).toMatchObject({ status: 409, code: 'PERSONAL_ACCESS_TOKENS_DISABLED' });
      const page = (await listOwn(w.agent(w.ada)).expect(200)).body;
      expect(myPersonalAccessTokenListSchema.parse(page)).toEqual({ enabled: false, items: [], nextCursor: null });
      expect(await w.count('personal_access_tokens')).toBe(0);
    });

    it('is read and changed by the organization administrator, never cached, and the change is idempotent', async () => {
      const before = await w.as(w.http.get('/v1/personal-access-tokens-setting'), owner).expect(200);
      expect(personalAccessTokensSettingSchema.parse(before.body)).toEqual({ enabled: false, updatedAt: null });
      expect(before.headers['cache-control']).toBe('no-store');
      const on = await setSwitch(owner, true).expect(200);
      expect(on.headers['cache-control']).toBe('no-store');
      expect(personalAccessTokensSettingSchema.parse(on.body)).toMatchObject({ enabled: true });
      expect((on.body as { updatedAt: string }).updatedAt).not.toBeNull();
      expect((await setSwitch(owner, true).expect(200)).body).toEqual(on.body);
      expect((await w.as(w.http.get('/v1/personal-access-tokens-setting'), owner).expect(200)).body).toEqual(on.body);
      await setSwitch(owner, false).expect(200);
      expect((await w.as(w.http.get('/v1/personal-access-tokens-setting'), owner).expect(200)).body).toMatchObject({ enabled: false });
    });

    it('answers 403 to an agent that is not the administrator, 401 without a credential, 422 to a body that is not a boolean', async () => {
      for (const who of [w.agent(w.ada), w.agent(w.sam)]) {
        expect(w.problem(await setSwitch(who, true).expect(403))).toMatchObject({ status: 403 });
        await w.as(w.http.get('/v1/personal-access-tokens-setting'), who).expect(403);
      }
      await w.http.put('/v1/personal-access-tokens-setting').send({ enabled: true }).expect(401);
      await w.as(w.http.put('/v1/personal-access-tokens-setting'), owner).send({ enabled: 'yes' }).expect(422);
      await w.as(w.http.put('/v1/personal-access-tokens-setting'), owner).send({ enabled: true, extra: 1 }).expect(422);
      expect(await w.count('integration_settings')).toBe(0);
    });

    it('answers 403 to a personal access token, even the one of the administrator', async () => {
      await enable();
      const { token } = await created(owner);
      for (const res of [await w.http.get('/v1/personal-access-tokens-setting').set(bearer(token)), await w.http.put('/v1/personal-access-tokens-setting').set(bearer(token)).send({ enabled: false })]) {
        expect(res.status).toBe(403);
        expect(w.problem(res)).toMatchObject({ code: 'INSUFFICIENT_ROLE' }); // a token has no administration (ADR-0131 §1): the use case answers as for any agent that is not the administrator
      }
      expect((await w.as(w.http.get('/v1/personal-access-tokens-setting'), owner).expect(200)).body).toMatchObject({ enabled: true });
    });
  });

  describe('creating a token', () => {
    beforeEach(enable);

    it('answers 201 with the id and the plaintext token, never cached, and the token authenticates the agent in every product it belongs to', async () => {
      await adaAndBobInBoth();
      const res = await create(w.agent(w.ada), { name: 'ci' }).expect(201);
      expect(res.headers['cache-control']).toBe('no-store');
      const made = personalAccessTokenCreatedSchema.parse(res.body);
      expect(made.token).toMatch(/^tsp_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
      expect(made.token.startsWith(`tsp_${made.prefix}_`)).toBe(true);
      const me = await whoAmI(made.token).expect(200);
      expect(JSON.stringify(me.body)).toContain(w.productA);
      expect(JSON.stringify(me.body)).toContain(w.productB);
      await w.http.get('/v1/tickets').set(bearer(made.token)).expect(200);
      expect((await stored(made.id))?.['agentId']).toEqual(toBinary(w.ada));
    });

    it('stores only the hash: the plaintext and its secret are nowhere in the document, and the name is trimmed', async () => {
      const { id, token } = await created(w.agent(w.ada), { name: '  Backoffice de Ventas  ' });
      const doc = await stored(id);
      expect(doc).toMatchObject({ name: 'Backoffice de Ventas', revokedAt: null, lastUsedAt: null });
      expect(doc?.['secretHash']).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(doc)).not.toContain(token);
      expect(JSON.stringify(doc)).not.toContain(token.split('_').slice(2).join('_'));
    });

    it.each([
      ['absent', undefined, 90],
      ['30', 30, 30],
      ['90', 90, 90],
      ['365', 365, 365],
      ['null (no expiry)', null, null],
    ])('takes expiresInDays %s', async (_label, expiresInDays, days) => {
      const made = await created(w.agent(w.ada), { name: 'ci', ...(expiresInDays === undefined ? {} : { expiresInDays }) });
      expect(made.expiresAt).toBe(days === null ? null : new Date(w.clock.now().getTime() + days * DAY).toISOString());
    });

    it('answers 422 to a lifetime that is not offered, an empty or too long name and a field nobody declared', async () => {
      for (const body of [{ name: 'ci', expiresInDays: 7 }, { name: 'ci', expiresInDays: '30' }, { name: '   ' }, { name: 'x'.repeat(101) }, {}, { name: 'ci', prefix: 'tsp_x' }]) {
        expect(w.problem(await create(w.agent(w.ada), body).expect(422))).toMatchObject({ status: 422 });
      }
      expect(await w.count('personal_access_tokens')).toBe(0);
    });

    it('refuses the 11th active token of an agent with 409, and a revoked one frees a place', async () => {
      const first = await created(w.agent(w.ada), { name: 'first' });
      for (let n = 2; n <= 10; n += 1) await created(w.agent(w.ada), { name: `token ${n}` });
      expect(w.problem(await create(w.agent(w.ada), { name: 'eleventh' }).expect(409))).toMatchObject({ status: 409, code: 'PERSONAL_ACCESS_TOKEN_LIMIT_REACHED' });
      await created(w.agent(w.bob), { name: 'another agent has its own ten' });
      await revokeOwn(w.agent(w.ada), first.id).expect(204);
      await created(w.agent(w.ada), { name: 'eleventh' });
    });

    it('answers 401 without a credential and 403 to a personal access token: a leaked token cannot fabricate another', async () => {
      await w.http.post('/v1/me/personal-access-tokens').send({ name: 'ci' }).expect(401);
      const { token } = await created(w.agent(w.ada));
      const refused = await w.http.post('/v1/me/personal-access-tokens').set(bearer(token)).send({ name: 'second' });
      expect(refused.status).toBe(403);
      expect(w.problem(refused)).toMatchObject({ code: 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED' });
      expect(await w.count('personal_access_tokens')).toBe(1);
    });

    it('answers 401 AUTHENTICATION_FAILED to a service API key: it travels in X-API-Key, which the agent guard does not read', async () => {
      const refused = await w.as(w.http.post('/v1/me/personal-access-tokens'), w.service(w.serviceKeyA)).send({ name: 'ci' });
      expect(refused.status).toBe(401);
      expect(w.problem(refused)).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED' });
      expect(await w.count('personal_access_tokens')).toBe(0);
    });
  });

  describe('listing and revoking the own tokens', () => {
    beforeEach(enable);

    it('lists newest first with no secret, no hash and no owner, a page at a time', async () => {
      const a = await created(w.agent(w.ada), { name: 'a' });
      const b = await created(w.agent(w.ada), { name: 'b', expiresInDays: null });
      const c = await created(w.agent(w.ada), { name: 'c' });
      await created(w.agent(w.bob), { name: 'bob' });
      const res = await listOwn(w.agent(w.ada)).expect(200);
      const page = myPersonalAccessTokenListSchema.parse(res.body);
      expect(page.enabled).toBe(true);
      expect(page.items.map((item) => item.id)).toEqual([c.id, b.id, a.id]);
      expect(page.items[1]).toMatchObject({ name: 'b', prefix: b.prefix, expiresAt: null, lastUsedAt: null, revokedAt: null });
      expect(JSON.stringify(res.body)).not.toMatch(/tsp_|secret|hash|agentId/);
      const first = (await listOwn(w.agent(w.ada), '?limit=2').expect(200)).body as { items: Array<{ id: string }>; nextCursor: string };
      expect(first.items.map((item) => item.id)).toEqual([c.id, b.id]);
      const next = (await listOwn(w.agent(w.ada), `?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`).expect(200)).body as { items: Array<{ id: string }>; nextCursor: string | null };
      expect(next).toEqual({ enabled: true, items: [expect.objectContaining({ id: a.id })], nextCursor: null });
      await listOwn(w.agent(w.ada), '?limit=0').expect(422);
      await listOwn(w.agent(w.ada), `?agentId=${w.bob}`).expect(422);
    });

    it('keeps listing, with the switch off, so people can clean up', async () => {
      const { id } = await created(w.agent(w.ada));
      await setSwitch(owner, false).expect(200);
      const page = (await listOwn(w.agent(w.ada)).expect(200)).body as { enabled: boolean; items: Array<{ id: string }> };
      expect([page.enabled, page.items.map((item) => item.id)]).toEqual([false, [id]]);
      await revokeOwn(w.agent(w.ada), id).expect(204);
    });

    it('revokes with 204, cuts the next call, keeps the token listed with its instant and is idempotent', async () => {
      const { id, token } = await created(w.agent(w.ada));
      await whoAmI(token).expect(200);
      w.clock.advance({ minutes: 5 });
      await revokeOwn(w.agent(w.ada), id).expect(204);
      const revokedAt = (await stored(id))?.['revokedAt'] as Date;
      expect(revokedAt.toISOString()).toBe(w.clock.now().toISOString());
      expect((await whoAmI(token)).status).toBe(401);
      w.clock.advance({ minutes: 5 });
      await revokeOwn(w.agent(w.ada), id).expect(204);
      expect((await stored(id))?.['revokedAt']).toEqual(revokedAt); // nothing was written again
      const row = ((await listOwn(w.agent(w.ada)).expect(200)).body as { items: Array<{ revokedAt: string | null }> }).items[0];
      expect(row?.revokedAt).toBe(revokedAt.toISOString());
    });

    it('answers 404 to the token of another agent (and leaves it working) and to an id that is not one', async () => {
      const bobs = await created(w.agent(w.bob), { name: 'bob' });
      expect(w.problem(await revokeOwn(w.agent(w.ada), bobs.id).expect(404))).toMatchObject({ status: 404 });
      await revokeOwn(w.agent(w.ada), '00000000-0000-7000-8000-0000000000ee').expect(404);
      await revokeOwn(w.agent(w.ada), 'not-an-id').expect(404);
      await whoAmI(bobs.token).expect(200);
    });

    it('answers 403 to a personal access token on every own route', async () => {
      const { id, token } = await created(w.agent(w.ada));
      for (const res of [await w.http.get('/v1/me/personal-access-tokens').set(bearer(token)), await w.http.post(`/v1/me/personal-access-tokens/${id}/revocation`).set(bearer(token))]) {
        expect(res.status).toBe(403);
        expect(w.problem(res)).toMatchObject({ code: 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED' });
      }
      await whoAmI(token).expect(200); // not revoked by the refused call
    });
  });

  describe('the administrator: /v1/personal-access-tokens', () => {
    beforeEach(enable);

    it('lists the tokens of every agent with their owner, narrows to one agent, pages and never shows a secret', async () => {
      const ada = await created(w.agent(w.ada), { name: 'ada' });
      const bob = await created(w.agent(w.bob), { name: 'bob' });
      const all = adminPersonalAccessTokenListSchema.parse((await listAll(owner).expect(200)).body);
      expect(all.items.map((item) => [item.id, item.agentId])).toEqual([[bob.id, w.bob], [ada.id, w.ada]]);
      expect(JSON.stringify(all)).not.toMatch(/tsp_|secret|hash/);
      const mine = adminPersonalAccessTokenListSchema.parse((await listAll(owner, `?agentId=${w.ada}`).expect(200)).body);
      expect(mine.items.map((item) => item.id)).toEqual([ada.id]);
      const first = (await listAll(owner, '?limit=1').expect(200)).body as { items: unknown[]; nextCursor: string };
      expect(first.items).toHaveLength(1);
      expect((await listAll(owner, `?limit=1&cursor=${encodeURIComponent(first.nextCursor)}`).expect(200)).body).toMatchObject({ items: [{ id: ada.id }], nextCursor: null });
      await listAll(owner, '?agentId=nope').expect(422);
    });

    it('lists with the switch off, and revokes the token of another agent with 204, idempotently', async () => {
      const { id, token } = await created(w.agent(w.ada));
      await whoAmI(token).expect(200);
      await setSwitch(owner, false).expect(200);
      expect(((await listAll(owner).expect(200)).body as { items: unknown[] }).items).toHaveLength(1);
      await setSwitch(owner, true).expect(200);
      await revokeAny(owner, id).expect(204);
      await revokeAny(owner, id).expect(204);
      expect((await whoAmI(token)).status).toBe(401);
      expect(((await listAll(owner).expect(200)).body as { items: Array<{ revokedAt: string | null }> }).items[0]?.revokedAt).not.toBeNull();
      await revokeAny(owner, '00000000-0000-7000-8000-0000000000ee').expect(404);
      await w.dispatcher.drain();
      const entries = await w.audit.listByAggregate('PersonalAccessToken', id);
      expect(entries.map((entry) => entry.eventType)).toEqual(['identity.personal-access-token-created', 'identity.personal-access-token-revoked']);
    });

    it('answers 403 to agents that are not the administrator, on both routes, and changes nothing', async () => {
      const { id, token } = await created(w.agent(w.ada));
      for (const who of [w.agent(w.ada), w.agent(w.sam), w.agent(w.bob)]) {
        expect(w.problem(await listAll(who).expect(403))).toMatchObject({ status: 403 });
        await revokeAny(who, id).expect(403);
      }
      await whoAmI(token).expect(200);
      await w.http.get('/v1/personal-access-tokens').expect(401);
    });

    it('answers 403 to a personal access token, even the one of the administrator', async () => {
      const { id } = await created(w.agent(w.ada));
      const { token } = await created(owner);
      for (const res of [await w.http.get('/v1/personal-access-tokens').set(bearer(token)), await w.http.post(`/v1/personal-access-tokens/${id}/revocation`).set(bearer(token))]) {
        expect(res.status).toBe(403);
        expect(w.problem(res)).toMatchObject({ code: 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED' });
      }
      expect((await stored(id))?.['revokedAt']).toBeNull();
    });
  });

  describe('what a token never says, and what stops it', () => {
    beforeEach(enable);

    it('says the secret nowhere else: not in a list, an event, the audit trail, a log line or an error', async () => {
      const { id, token } = await created(w.agent(w.ada));
      const hash = (await stored(id))?.['secretHash'] as string;
      await w.dispatcher.drain();
      const afterwards = [
        (await listOwn(w.agent(w.ada)).expect(200)).body,
        (await listAll(owner).expect(200)).body,
        w.problem(await create(w.agent(w.ada), { name: '' }).expect(422)),
        w.problem(await w.http.post('/v1/me/personal-access-tokens').set(bearer(token)).send({ name: 'x' })),
        await w.connection.collection('outbox').find().toArray(),
        await w.connection.collection('audit_entries').find().toArray(),
        logs.lines,
      ];
      logs.expectCaptured();
      const text = JSON.stringify(afterwards);
      for (const secret of [token, token.split('_').slice(2).join('_'), hash]) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/tsp_/);
    });

    it('stops working with the agent: deactivating it revokes its tokens, and a token with the switch off is refused', async () => {
      const { token } = await created(w.agent(w.ada));
      await setSwitch(owner, false).expect(200);
      expect((await whoAmI(token)).status).toBe(401);
      await setSwitch(owner, true).expect(200);
      await whoAmI(token).expect(200);
      expectOk(await w.app.get(DeactivateAgent).execute({ actor: admin, agentId: w.ada }));
      expect((await whoAmI(token)).status).toBe(401);
    });
  });
});
