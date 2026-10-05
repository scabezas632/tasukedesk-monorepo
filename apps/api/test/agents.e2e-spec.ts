import { agentListSchema, agentSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetPlatformAdmin } from '../src/identity/application/set-platform-admin.js';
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
    expectOk(await w.app.get(SetPlatformAdmin).execute({ actor: admin, agentId: w.root, platformAdmin: true }));
    owner = w.agent(w.root);
  });

  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/agents${query}`), who);
  const get = (who: Headers, id: string) => w.as(w.http.get(`/v1/agents/${id}`), who);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId)).accessToken}` });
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

  // Whoever is not a platform admin is refused by the use case, on both routes, whatever their roles: the guard only authenticates (golden rule 9).
  describe('who may', () => {
    it('refuses every agent that is not a platform admin with a 403 INSUFFICIENT_ROLE, a PRODUCT_ADMIN included', async () => {
      const { agentId: productAdmin } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Product Admin' }));
      expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: productAdmin, productId: w.productA, role: 'PRODUCT_ADMIN' }));
      for (const who of [w.agent(w.ada), w.agent(w.sam), w.agent(w.grace), w.agent(w.bob), await tokenOf(productAdmin)]) {
        expect(w.problem(await list(who).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
        expect(w.problem(await get(who, w.ada).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
      }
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
