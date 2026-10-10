import { agentListSchema, agentSchema } from '@tasuke/contracts';
import { TEST_TENANT_ID } from './support/tenant.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { LETTERED_AGENT, storeAgent } from './support/lettered-ids.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';

const SECRET_EMAIL = 'canary.agent@example.test';
const SECRET_SUBJECT = 'subject-canary-must-never-leak';

/**
 * Reading the agents through the real app: the list and the detail of the platform admins (ADR-0017). Who reads is decided by the use case (the guard only
 * authenticates), what is read has no personal data (golden rule 7), and the pages are keyset pages in the order of the id.
 */
describe('agents through the app: GET /v1/agents and GET /v1/agents/:id', () => {
  const w = ticketingWorld();
  let owner: Headers; // a platform admin without a membership anywhere: the world's `root`, marked

  beforeEach(async () => {
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
  });

  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/agents${query}`), who);
  const get = (who: Headers, id: string) => w.as(w.http.get(`/v1/agents/${id}`), who);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const pageOf = async (who: Headers, query = '') => {
    const res = await list(who, query).expect(200);
    expect(agentListSchema.parse(res.body)).toEqual(res.body);
    return res.body as { items: Array<{ id: string }>; nextCursor: string | null };
  };

  describe('the list', () => {
    it('lists the agents newest first, with the roles and the platform mark, as the contract says', async () => {
      const page = await pageOf(owner);
      expect(page.items.map((i) => i.id)).toEqual([w.bob, w.root, w.sam, w.grace, w.ada]);
      expect(page.nextCursor).toBeNull();
      expect(page.items.find((i) => i.id === w.ada)).toMatchObject({ displayName: 'Ada Lovelace', active: true, platformAdmin: false, memberships: [{ productId: w.productA, role: 'AGENT' }], identities: [] });
      expect(page.items.find((i) => i.id === w.root)).toMatchObject({ platformAdmin: true, memberships: [] });
    });

    it('narrows to the agents that hold a role in a product', async () => {
      expect((await pageOf(owner, `?productId=${w.productA}`)).items.map((i) => i.id)).toEqual([w.sam, w.grace, w.ada]);
      expect((await pageOf(owner, `?productId=${w.productB}`)).items.map((i) => i.id)).toEqual([w.bob]);
      expect((await pageOf(owner, `?productId=${w.productEmpty}`)).items).toEqual([]);
    });

    it('walks the list a page at a time: every agent once, newest first, and the last page promises no more', async () => {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 10; guard += 1) {
        const page = await pageOf(owner, `?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
        seen.push(...page.items.map((i) => i.id));
        if (page.nextCursor === null) break;
        expect(page.items).toHaveLength(2);
        cursor = page.nextCursor;
      }
      expect(seen).toEqual([w.bob, w.root, w.sam, w.grace, w.ada]);
    });

    it('is not moved by an agent registered between two pages', async () => {
      const first = await pageOf(owner, '?limit=2');
      expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Latecomer' }));
      const rest = await pageOf(owner, `?limit=10&cursor=${encodeURIComponent(first.nextCursor as string)}`);
      expect([...first.items, ...rest.items].map((i) => i.id)).toEqual([w.bob, w.root, w.sam, w.grace, w.ada]);
    });

    it('says nothing personal: no e-mail, no subject at a provider, only the provider', async () => {
      const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Canary Agent', email: SECRET_EMAIL }));
      expectOk(await w.app.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: SECRET_SUBJECT }));
      const res = await list(owner).expect(200);
      const text = JSON.stringify(res.body);
      expect(text).toContain('Canary Agent');
      expect(text).toContain('"provider":"google"');
      expect(text).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_SUBJECT}`));
      expect(JSON.stringify((await get(owner, agentId).expect(200)).body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_SUBJECT}`));
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a product that is not an id', '?productId=ibu'],
      ['a parameter nobody declared', '?sort=asc'],
      ['an empty cursor', '?cursor='],
    ])('refuses %s with a 422, listing nothing', async (_, query) => {
      expect(w.problem(await list(owner, query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('answers 422 INVALID_LIST_QUERY for a cursor that is not one the API made, naming no value', async () => {
      const res = await list(owner, '?cursor=bm90IGEgY3Vyc29y').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', status: 422, detail: 'Invalid list query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('bm90IGEgY3Vyc29y');
    });
  });

  describe('the detail', () => {
    it('answers the agent as the contract says, found by any spelling of its id', async () => {
      await storeAgent(w.app, LETTERED_AGENT); // an id with letters: its upper case is another text for the same id
      const res = await get(owner, LETTERED_AGENT.toUpperCase()).expect(200);
      expect(agentSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({ id: LETTERED_AGENT, displayName: 'Lettered Agent', memberships: [] });
      expect((await get(owner, w.ada).expect(200)).body).toMatchObject({ id: w.ada, displayName: 'Ada Lovelace', memberships: [{ productId: w.productA, role: 'AGENT' }] });
    });

    it.each([['an agent that does not exist', '00000000-0000-7000-8000-0000000000ee'], ['text that is not an id', 'ada@example.test']])('answers 404 AGENT_NOT_FOUND for %s, without repeating it', async (_, id) => {
      const res = await get(owner, encodeURIComponent(id)).expect(404);
      expect(w.problem(res)).toMatchObject({ code: 'AGENT_NOT_FOUND', status: 404 });
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });
  });

  // The use case decides who reads, on both routes: the guard only authenticates (golden rule 9). A platform admin reads every agent; a PRODUCT_ADMIN the agents that hold a
  // role in a product they administer (ADR-0036); everybody else is refused, whatever their roles.
  describe('who may', () => {
    it('refuses every agent that is no admin with a 403 INSUFFICIENT_ROLE', async () => {
      for (const who of [w.agent(w.ada), w.agent(w.sam), w.agent(w.grace), w.agent(w.bob)]) {
        expect(w.problem(await list(who, `?productId=${w.productA}`).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
        expect(w.problem(await get(who, w.ada).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
      }
    });

    describe('a PRODUCT_ADMIN of product A', () => {
      let pa: Headers;
      let paId: string;
      let both: string; // an agent with a role in A and in B
      beforeEach(async () => {
        paId = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Product Admin' })).agentId;
        expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: paId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
        both = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Both Products' })).agentId;
        expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: both, productId: w.productA, role: 'AGENT' }));
        expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: both, productId: w.productB, role: 'SUPERVISOR' }));
        pa = await tokenOf(paId);
      });

      it('lists the agents of their product, and only the roles they hold there', async () => {
        const page = await pageOf(pa, `?productId=${w.productA.toUpperCase()}`);
        expect(page.items.map((i) => i.id)).toEqual([both, paId, w.sam, w.grace, w.ada]);
        expect(page.items.find((i) => i.id === both)).toMatchObject({ memberships: [{ productId: w.productA, role: 'AGENT' }] }); // the SUPERVISOR role in B is not theirs to read
        expect(JSON.stringify(page)).not.toContain(w.productB);
      });

      it('must say which product to list: 422 INVALID_LIST_QUERY naming productId', async () => {
        const res = await list(pa).expect(422);
        expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', status: 422 });
        expect(JSON.stringify(res.body)).toContain('productId');
      });

      it('is refused a product they do not administer, one that is empty and one that does not exist alike: 403', async () => {
        for (const productId of [w.productB, w.productEmpty, '00000000-0000-7000-8000-0000000000ee']) {
          expect(w.problem(await list(pa, `?productId=${productId}`).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
        }
      });

      it('pages through their product like a platform admin does', async () => {
        const first = await pageOf(pa, `?productId=${w.productA}&limit=2`);
        expect(first.items.map((i) => i.id)).toEqual([both, paId]);
        const rest = await pageOf(pa, `?productId=${w.productA}&limit=10&cursor=${encodeURIComponent(first.nextCursor as string)}`);
        expect(rest.items.map((i) => i.id)).toEqual([w.sam, w.grace, w.ada]);
        expect(rest.nextCursor).toBeNull();
      });

      it('reads an agent of their product (any spelling of its id), as the contract says and without the roles elsewhere', async () => {
        const res = await get(pa, both.toUpperCase()).expect(200);
        expect(agentSchema.parse(res.body)).toEqual(res.body);
        expect(res.body).toMatchObject({ id: both, memberships: [{ productId: w.productA, role: 'AGENT' }] });
        await get(pa, w.ada).expect(200);
      });

      it('does not find an agent that holds no role in their product: 404 AGENT_NOT_FOUND, the same as for one that does not exist', async () => {
        for (const id of [w.bob, w.root, '00000000-0000-7000-8000-0000000000ee']) {
          expect(w.problem(await get(pa, id).expect(404))).toMatchObject({ code: 'AGENT_NOT_FOUND', status: 404 });
        }
      });

      it('reads the products they administer, however many: a PRODUCT_ADMIN of A and B reads both', async () => {
        expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: paId, productId: w.productB, role: 'PRODUCT_ADMIN' }));
        expect((await pageOf(pa, `?productId=${w.productB}`)).items.map((i) => i.id)).toEqual([both, paId, w.bob]);
        await get(pa, w.bob).expect(200);
      });

      it('reads, and nothing more: granting, revoking, the platform mark and deactivation stay with the platform admins', async () => {
        const { agentId: target } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Target' }));
        await w.as(w.http.put(`/v1/agents/${target}/roles/${w.productA}`), pa).send({ role: 'AGENT' }).expect(403);
        await w.as(w.http.delete(`/v1/agents/${w.ada}/roles/${w.productA}`), pa).expect(403);
        await w.as(w.http.put(`/v1/agents/${target}/platform-admin`), pa).expect(403);
        await w.as(w.http.post(`/v1/agents/${w.ada}/deactivation`), pa).expect(403);
        await w.as(w.http.post('/v1/agents'), pa).send({ displayName: 'Nope' }).expect(403);
        expect((await get(owner, w.ada).expect(200)).body).toMatchObject({ active: true, memberships: [{ productId: w.productA, role: 'AGENT' }] });
      });

      it('says nothing personal: no e-mail, no subject at a provider', async () => {
        expectOk(await w.app.get(LinkAgentIdentity).execute({ actor: admin, agentId: w.ada, provider: 'google', subject: SECRET_SUBJECT }));
        const text = JSON.stringify([(await list(pa, `?productId=${w.productA}`).expect(200)).body, (await get(pa, w.ada).expect(200)).body]);
        expect(text).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_SUBJECT}`));
      });
    });

    it('does not tell an outsider whether an agent exists: the policy answers before the store is asked', async () => {
      expect((await get(w.agent(w.ada), '00000000-0000-7000-8000-0000000000ee').expect(403)).status).toBe(403);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await list(await w.customer()).expect(401);
      await list(w.service(w.serviceKeyA)).expect(401);
      await w.http.get('/v1/agents').expect(401);
      await get(w.service(w.serviceKeyA), w.ada).expect(401);
      await w.http.get(`/v1/agents/${w.ada}`).expect(401);
    });
  });
});
