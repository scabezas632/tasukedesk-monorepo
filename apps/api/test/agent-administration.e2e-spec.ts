import { agentCreatedSchema } from '@tasuke/contracts';
import { TEST_TENANT_ID } from './support/tenant.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { LETTERED_ADMIN, LETTERED_AGENT, LETTERED_PRODUCT, storeAgent, storeProduct } from './support/lettered-ids.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';

const SECRET_EMAIL = 'canary.agent@example.test';
const SECRET_SUBJECT = 'subject-canary-must-never-leak';
const SECRET_NAME = 'Canary Agent';

/**
 * The administration of agents through the real app (ADR-0017, ADR-0026): who may, what is written, what is audited and what is never said. The guard only
 * authenticates; the use case authorizes (golden rule 9), and the personal data of an agent (its e-mail, its subject at a provider) goes in and never comes out
 * (golden rule 7): not in a response, an event, the audit trail or a log line.
 */
describe('agent administration through the app: POST /v1/agents and POST /v1/agents/:id/identities', () => {
  const w = ticketingWorld();
  let owner: Headers; // a platform admin without a membership anywhere: the world's `root`, marked
  const logs = captureLogs();

  beforeEach(async () => {
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
    await w.dispatcher.drain();
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const register = (who: Headers, body: unknown) => w.as(w.http.post('/v1/agents'), who).send(body as object);
  const link = (who: Headers, id: string, body: unknown) => w.as(w.http.post(`/v1/agents/${id}/identities`), who).send(body as object);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const storedAgent = (id: string) => w.connection.collection('agents').findOne({ _id: toBinary(id) });
  const productAdmin = async (): Promise<Headers> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Product Admin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    return tokenOf(agentId);
  };
  const outsiders = async (): Promise<Headers[]> => [w.agent(w.ada), w.agent(w.sam), w.agent(w.grace), w.agent(w.bob), await productAdmin()];
  const nothingElsePersonal = async (): Promise<void> => {
    logs.expectLive(); // these flows log nothing on purpose: what is proved is that the spies would have seen it
    const everything = JSON.stringify([logs.lines, await w.connection.collection('outbox').find().toArray(), await w.connection.collection('audit_entries').find().toArray()]);
    expect(everything).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_SUBJECT}|${SECRET_NAME}`));
  };

  describe('registering an agent', () => {
    it('creates the agent: 201 with its id, active, with no role and not a platform admin, and the personal data stays in the aggregate', async () => {
      const res = await register(owner, { displayName: `  ${SECRET_NAME} `, email: SECRET_EMAIL }).expect(201);
      expect(agentCreatedSchema.parse(res.body)).toEqual(res.body);
      const { id } = res.body as { id: string };
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}`)); // the answer is the id, nothing else
      expect(await storedAgent(id)).toMatchObject({ displayName: SECRET_NAME, email: SECRET_EMAIL, active: true, tenantAdmin: false, memberships: [], identities: [] });
      expect((await w.as(w.http.get(`/v1/agents/${id}`), owner).expect(200)).body).toMatchObject({ id, displayName: SECRET_NAME, platformAdmin: false });
    });

    it('records agent-registered with the acting admin as its actor, and the audit trail keeps ids and the mark only', async () => {
      const { id } = (await register(owner, { displayName: SECRET_NAME, email: SECRET_EMAIL }).expect(201)).body as { id: string };
      await w.dispatcher.drain();
      const entries = await w.audit.listByAggregate('Agent', id);
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([['identity.agent-registered', { agentId: id, platformAdmin: false }, { type: 'AGENT', id: w.root }]]);
      await nothingElsePersonal();
    });

    // ADR-0017: the first PLATFORM_ADMIN comes from the deployment, and a role is granted afterwards by a use case that bans self-grants: so a registration body that tries
    // to carry either is refused as a body, not quietly ignored.
    it.each([
      ['the platform mark', { platformAdmin: true }],
      ['a role', { role: 'PRODUCT_ADMIN' }],
      ['an identity', { identities: [{ provider: 'google', subject: 's' }] }],
    ])('refuses a body that carries %s, writing nothing', async (_, extra) => {
      const before = await w.count('agents');
      expect(w.problem(await register(owner, { displayName: 'Ada', ...extra }).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
      expect(await w.count('agents')).toBe(before);
    });

    it.each([
      ['no name', {}],
      ['a blank name', { displayName: '   ' }],
      ['a name that is not text', { displayName: 42 }],
    ])('refuses %s with a 422, writing nothing', async (_, body) => {
      const before = await w.count('agents');
      expect(w.problem(await register(owner, body).expect(422)).status).toBe(422);
      expect(await w.count('agents')).toBe(before);
    });

    it('answers 422 INVALID_AGENT_DATA for an address that is not one, naming the field and never the value', async () => {
      const res = await register(owner, { displayName: 'Ada', email: 'not an address' }).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_AGENT_DATA', status: 422, detail: 'Invalid agent data: email' });
      expect(JSON.stringify(res.body)).not.toContain('not an address');
    });

    it('refuses every agent that is not a platform admin with a 403, a PRODUCT_ADMIN included, writing nothing', async () => {
      const before = await w.count('agents');
      for (const who of await outsiders()) expect(w.problem(await register(who, { displayName: 'Mallory' }).expect(403))).toMatchObject({ code: 'INSUFFICIENT_ROLE', status: 403 });
      expect(await w.count('agents')).toBe(before + 1); // the product admin of the helper above is the only one registered
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const before = await w.count('agents');
      await register(await w.customer(), { displayName: 'Mallory' }).expect(401);
      await register(w.service(w.serviceKeyA), { displayName: 'Mallory' }).expect(401);
      await w.http.post('/v1/agents').send({ displayName: 'Mallory' }).expect(401);
      expect(await w.count('agents')).toBe(before);
    });
  });

  describe('linking an identity', () => {
    const registered = async (): Promise<string> => ((await register(owner, { displayName: SECRET_NAME, email: SECRET_EMAIL }).expect(201)).body as { id: string }).id;

    it('links it: 204 with nothing in the body; the agent can then be found by that identity, and the list says only the provider', async () => {
      const id = await registered();
      const res = await link(owner, id, { provider: 'google', subject: SECRET_SUBJECT }).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect(await storedAgent(id)).toMatchObject({ identities: [{ provider: 'google', subject: SECRET_SUBJECT }] });
      const detail = (await w.as(w.http.get(`/v1/agents/${id}`), owner).expect(200)).body;
      expect(detail).toMatchObject({ identities: [{ provider: 'google' }] });
      expect(JSON.stringify(detail)).not.toContain(SECRET_SUBJECT);
    });

    it('records identity-linked with the provider only, and neither the subject nor the e-mail reaches an event, the audit trail or a log', async () => {
      const id = await registered();
      await link(owner, id, { provider: 'google', subject: SECRET_SUBJECT }).expect(204);
      await w.dispatcher.drain();
      expect((await w.audit.listByAggregate('Agent', id)).map((e) => [e.eventType, e.facts])).toEqual([
        ['identity.agent-registered', { agentId: id, platformAdmin: false }],
        ['identity.identity-linked', { agentId: id, provider: 'google' }],
      ]);
      await nothingElsePersonal();
    });

    it('finds the agent by any spelling of its id', async () => {
      await storeAgent(w.app, LETTERED_AGENT); // an id with letters: its upper case is another text for the same id
      await link(owner, LETTERED_AGENT.toUpperCase(), { provider: 'google', subject: 's-1' }).expect(204);
      expect(await storedAgent(LETTERED_AGENT)).toMatchObject({ identities: [{ provider: 'google', subject: 's-1' }] });
    });

    it('lets a platform admin link another identity to its own account: it adds no privilege (ADR-0026)', async () => {
      await link(owner, w.root, { provider: 'google', subject: 'own-subject' }).expect(204);
    });

    it('answers 409 IDENTITY_ALREADY_LINKED for an identity that another agent owns, and for one the agent already has, writing nothing more', async () => {
      const [first, second] = [await registered(), await registered()];
      await link(owner, first, { provider: 'google', subject: SECRET_SUBJECT }).expect(204);
      const events = await w.count('outbox');
      const taken = await link(owner, second, { provider: 'google', subject: SECRET_SUBJECT }).expect(409);
      expect(w.problem(taken)).toMatchObject({ code: 'IDENTITY_ALREADY_LINKED', status: 409 });
      expect(JSON.stringify(taken.body)).not.toContain(SECRET_SUBJECT); // not the subject
      expect(w.problem(await link(owner, first, { provider: 'google', subject: SECRET_SUBJECT }).expect(409)).code).toBe('IDENTITY_ALREADY_LINKED');
      expect(await w.count('outbox')).toBe(events);
    });

    it.each([['an agent that does not exist', '00000000-0000-7000-8000-0000000000ee'], ['text that is not an id', 'ada@example.test']])('answers 404 AGENT_NOT_FOUND for %s, without repeating it', async (_, id) => {
      const res = await link(owner, encodeURIComponent(id), { provider: 'google', subject: 's' }).expect(404);
      expect(w.problem(res)).toMatchObject({ code: 'AGENT_NOT_FOUND', status: 404 });
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it.each([
      ['a provider that is not a slug', { provider: 'Google', subject: 's' }, 'provider'],
      ['a subject of blanks', { provider: 'google', subject: '   ' }, 'subject'],
    ])('answers 422 INVALID_AGENT_DATA for %s, naming the field', async (_, body, field) => {
      const id = await registered();
      const res = await link(owner, id, body).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_AGENT_DATA', detail: `Invalid agent data: ${field}` });
    });

    it.each([
      ['no subject', { provider: 'google' }],
      ['no provider', { subject: 's' }],
      ['an e-mail to match by', { provider: 'google', subject: 's', email: 'ada@example.test' }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, body) => {
      const id = await registered();
      const events = await w.count('outbox');
      expect(w.problem(await link(owner, id, body).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('outbox')).toBe(events);
    });

    it('refuses every agent that is not a platform admin with a 403, before it is known whether the agent exists', async () => {
      const id = await registered();
      for (const who of await outsiders()) {
        expect(w.problem(await link(who, id, { provider: 'google', subject: 's' }).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect((await link(who, '00000000-0000-7000-8000-0000000000ee', { provider: 'google', subject: 's' }).expect(403)).status).toBe(403);
      }
      expect(await storedAgent(id)).toMatchObject({ identities: [] });
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await registered();
      await link(await w.customer(), id, { provider: 'google', subject: 's' }).expect(401);
      await link(w.service(w.serviceKeyA), id, { provider: 'google', subject: 's' }).expect(401);
      await w.http.post(`/v1/agents/${id}/identities`).send({ provider: 'google', subject: 's' }).expect(401);
      expect(await storedAgent(id)).toMatchObject({ identities: [] });
    });
  });

  describe('granting and revoking a role in a product', () => {
    const grant = (who: Headers, id: string, productId: string, body: unknown) => w.as(w.http.put(`/v1/agents/${id}/roles/${productId}`), who).send(body as object);
    const revoke = (who: Headers, id: string, productId: string) => w.as(w.http.delete(`/v1/agents/${id}/roles/${productId}`), who);
    const rolesOf = async (id: string) => ((await w.as(w.http.get(`/v1/agents/${id}`), owner).expect(200)).body as { memberships: Array<{ productId: string; role: string }> }).memberships;

    it('grants a role: 204 with nothing in the body, and the agent holds it at once (the token carries no role, golden rule 9)', async () => {
      expect(await rolesOf(w.sam)).toEqual([{ productId: w.productA, role: 'SUPERVISOR' }]);
      const res = await grant(owner, w.sam, w.productB, { role: 'AGENT' }).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect(await rolesOf(w.sam)).toEqual([{ productId: w.productA, role: 'SUPERVISOR' }, { productId: w.productB, role: 'AGENT' }]);
    });

    it('changes the role it already holds, and answers the same when it is the same role: nothing is written for a no-op', async () => {
      await grant(owner, w.ada, w.productA, { role: 'SUPERVISOR' }).expect(204);
      expect(await rolesOf(w.ada)).toEqual([{ productId: w.productA, role: 'SUPERVISOR' }]);
      await w.dispatcher.drain();
      const events = await w.count('outbox');
      await grant(owner, w.ada, w.productA, { role: 'SUPERVISOR' }).expect(204);
      expect(await w.count('outbox')).toBe(events);
    });

    it('audits the grant and the change with the ids, the roles and the acting admin: never a name', async () => {
      await grant(owner, w.sam, w.productB, { role: 'AGENT' }).expect(204);
      await grant(owner, w.sam, w.productB, { role: 'PRODUCT_ADMIN' }).expect(204);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Agent', w.sam)).filter((e) => e.eventType.startsWith('identity.product-role'));
      expect(entries.map((e) => [e.eventType, e.facts, e.productId, e.actor])).toEqual([
        ['identity.product-role-granted', { agentId: w.sam, productId: w.productA, role: 'SUPERVISOR' }, w.productA, { type: 'AGENT', id: admin.agentId }], // the world's own grant
        ['identity.product-role-granted', { agentId: w.sam, productId: w.productB, role: 'AGENT' }, w.productB, { type: 'AGENT', id: w.root }],
        ['identity.product-role-changed', { agentId: w.sam, productId: w.productB, from: 'AGENT', to: 'PRODUCT_ADMIN' }, w.productB, { type: 'AGENT', id: w.root }],
      ]);
      expect(JSON.stringify(entries)).not.toContain('Sam Supervisor');
    });

    it('revokes it: 204, and the agent leaves the teams of that product once the event is handled (a team member holds at least AGENT in the product, ADR-0017)', async () => {
      expect(await w.teamIdsOf(w.ada)).toEqual([w.helpDeskA]);
      await revoke(owner, w.ada, w.productA).expect(204);
      expect(await rolesOf(w.ada)).toEqual([]);
      await w.dispatcher.drain();
      expect(await w.teamIdsOf(w.ada)).toEqual([]);
      expect((await w.audit.listByAggregate('Agent', w.ada)).map((e) => e.eventType)).toContain('identity.product-role-revoked');
    });

    it('answers 404 MEMBERSHIP_NOT_FOUND for a role the agent does not hold, and for a product that is not an id, without repeating it', async () => {
      expect(w.problem(await revoke(owner, w.ada, w.productB).expect(404))).toMatchObject({ code: 'MEMBERSHIP_NOT_FOUND', status: 404 });
      const res = await revoke(owner, w.ada, encodeURIComponent('ada@example.test')).expect(404);
      expect(w.problem(res).code).toBe('MEMBERSHIP_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    // The same order on both routes: who is asked about (the agent in the path) is looked for before what is said about it (the product).
    it('says the agent is not found before it judges the product, on both routes', async () => {
      for (const product of ['00000000-0000-7000-8000-0000000000ee', 'iBuilder']) {
        expect(w.problem(await grant(owner, '00000000-0000-7000-8000-0000000000dd', product, { role: 'AGENT' }).expect(404)).code).toBe('AGENT_NOT_FOUND');
        expect(w.problem(await revoke(owner, '00000000-0000-7000-8000-0000000000dd', product).expect(404)).code).toBe('AGENT_NOT_FOUND');
      }
    });

    it('finds the product by any spelling of its id, and the membership keeps the canonical one', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // an id with letters: its upper case is another text for the same id
      await grant(owner, w.sam, LETTERED_PRODUCT.toUpperCase(), { role: 'AGENT' }).expect(204);
      expect(await rolesOf(w.sam)).toContainEqual({ productId: LETTERED_PRODUCT, role: 'AGENT' });
      await grant(owner, w.sam, LETTERED_PRODUCT.toUpperCase(), { role: 'SUPERVISOR' }).expect(204); // the membership it holds is found by another spelling: a change, not a second grant
      expect(await rolesOf(w.sam)).toContainEqual({ productId: LETTERED_PRODUCT, role: 'SUPERVISOR' });
      expect((await rolesOf(w.sam)).filter((m) => m.productId.toLowerCase() === LETTERED_PRODUCT)).toHaveLength(1);
      await revoke(owner, w.sam, LETTERED_PRODUCT.toUpperCase()).expect(204);
      expect((await rolesOf(w.sam)).filter((m) => m.productId.toLowerCase() === LETTERED_PRODUCT)).toEqual([]);
    });

    it('answers 404 AGENT_NOT_FOUND for an agent that does not exist or is not an id, on both routes', async () => {
      for (const id of ['00000000-0000-7000-8000-0000000000ee', 'ada%40example.test']) {
        expect(w.problem(await grant(owner, id, w.productA, { role: 'AGENT' }).expect(404)).code).toBe('AGENT_NOT_FOUND');
        expect(w.problem(await revoke(owner, id, w.productA).expect(404)).code).toBe('AGENT_NOT_FOUND');
      }
    });

    it.each([
      ['a product that does not exist', '00000000-0000-7000-8000-0000000000ee'],
      ['a product that is not an id', 'iBuilder'],
    ])('answers 422 INVALID_AGENT_DATA for %s, naming the field, and writes nothing', async (_, product) => {
      const events = await w.count('outbox');
      expect(w.problem(await grant(owner, w.ada, product, { role: 'AGENT' }).expect(422))).toMatchObject({ code: 'INVALID_AGENT_DATA', detail: 'Invalid agent data: productId' });
      expect(await w.count('outbox')).toBe(events);
    });

    it.each([
      ['no role', {}],
      ['a role that does not exist', { role: 'OWNER' }],
      ['the platform mark as a role', { role: 'PLATFORM_ADMIN' }],
      ['another key next to the role', { role: 'AGENT', platformAdmin: true }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, body) => {
      const events = await w.count('outbox');
      expect(w.problem(await grant(owner, w.ada, w.productA, body).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('outbox')).toBe(events);
    });

    // ADR-0026: nobody administers their own roles, and the answer does not depend on whether the role exists.
    it('refuses a platform admin that grants or revokes a role on their own account (403 SELF_ADMINISTRATION_NOT_ALLOWED), writing nothing', async () => {
      const events = await w.count('outbox');
      expect(w.problem(await grant(owner, w.root, w.productA, { role: 'PRODUCT_ADMIN' }).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await revoke(owner, w.root, w.productA).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(await w.count('outbox')).toBe(events);
    });

    it('refuses every agent that is not a platform admin (a PRODUCT_ADMIN of the product included): INSUFFICIENT_ROLE before anything is looked up', async () => {
      const events = await w.count('outbox');
      for (const who of await outsiders()) {
        expect(w.problem(await grant(who, w.grace, w.productA, { role: 'SUPERVISOR' }).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect(w.problem(await revoke(who, w.grace, w.productA).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect((await grant(who, w.grace, '00000000-0000-7000-8000-0000000000ee', { role: 'AGENT' }).expect(403)).status).toBe(403); // so no oracle for the products that exist
      }
      expect(await rolesOf(w.grace)).toEqual([{ productId: w.productA, role: 'AGENT' }]);
      expect(await w.count('outbox')).toBe(events + 2); // the product admin the helper registered, and its role (two events)
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await grant(await w.customer(), w.ada, w.productA, { role: 'SUPERVISOR' }).expect(401);
      await revoke(w.service(w.serviceKeyA), w.ada, w.productA).expect(401);
      await w.http.put(`/v1/agents/${w.ada}/roles/${w.productA}`).send({ role: 'SUPERVISOR' }).expect(401);
      await w.http.delete(`/v1/agents/${w.ada}/roles/${w.productA}`).expect(401);
      expect(await rolesOf(w.ada)).toEqual([{ productId: w.productA, role: 'AGENT' }]);
    });
  });

  describe('the permission «Responsable de privacidad» (ADR-0191 §2)', () => {
    const grant = (who: Headers, id: string) => w.as(w.http.put(`/v1/agents/${id}/privacy-officer`), who);
    const revoke = (who: Headers, id: string) => w.as(w.http.delete(`/v1/agents/${id}/privacy-officer`), who);
    const holds = async (id: string): Promise<boolean> => ((await w.as(w.http.get(`/v1/agents/${id}`), owner).expect(200)).body as { privacyOfficer: boolean }).privacyOfficer;

    it('is granted and revoked, idempotently, audited with the ids and the acting admin, and said by /v1/me', async () => {
      await grant(owner, w.ada).expect(204);
      await grant(owner, w.ada).expect(204);
      expect(await holds(w.ada)).toBe(true);
      expect((await w.as(w.http.get('/v1/me'), w.agent(w.ada)).expect(200)).body).toMatchObject({ privacyOfficer: true });
      await revoke(owner, w.ada).expect(204);
      await revoke(owner, w.ada).expect(204);
      expect(await holds(w.ada)).toBe(false);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Agent', w.ada)).filter((e) => e.eventType.startsWith('identity.privacy-officer'));
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([
        ['identity.privacy-officer-granted', { agentId: w.ada }, { type: 'AGENT', id: w.root }],
        ['identity.privacy-officer-revoked', { agentId: w.ada }, { type: 'AGENT', id: w.root }],
      ]);
    });

    it('is the organization administrator\'s to give, never on oneself', async () => {
      for (const who of await outsiders()) {
        expect(w.problem(await grant(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect(w.problem(await revoke(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
      }
      expect(w.problem(await grant(owner, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(await holds(w.grace)).toBe(false);
      await w.http.put(`/v1/agents/${w.ada}/privacy-officer`).expect(401);
    });
  });

  describe('the role Publicador (ADR-0173 §9)', () => {
    const grant = (who: Headers, id: string) => w.as(w.http.put(`/v1/agents/${id}/bulletin-publisher`), who);
    const revoke = (who: Headers, id: string) => w.as(w.http.delete(`/v1/agents/${id}/bulletin-publisher`), who);
    const holds = async (id: string): Promise<boolean> => ((await w.as(w.http.get(`/v1/agents/${id}`), owner).expect(200)).body as { bulletinPublisher: boolean }).bulletinPublisher;

    it('is granted and revoked, idempotently, audited with the ids and the acting admin, and said by /v1/me', async () => {
      await grant(owner, w.ada).expect(204);
      await grant(owner, w.ada).expect(204);
      expect(await holds(w.ada)).toBe(true);
      expect((await w.as(w.http.get('/v1/me'), w.agent(w.ada)).expect(200)).body).toMatchObject({ bulletinPublisher: true });
      await revoke(owner, w.ada).expect(204);
      await revoke(owner, w.ada).expect(204);
      expect(await holds(w.ada)).toBe(false);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Agent', w.ada)).filter((e) => e.eventType.startsWith('identity.bulletin-publisher'));
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([
        ['identity.bulletin-publisher-granted', { agentId: w.ada }, { type: 'AGENT', id: w.root }],
        ['identity.bulletin-publisher-revoked', { agentId: w.ada }, { type: 'AGENT', id: w.root }],
      ]);
    });

    it('is the organization administrator\'s to give, never on oneself, and needs an agent that exists', async () => {
      for (const who of await outsiders()) {
        expect(w.problem(await grant(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect(w.problem(await revoke(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
      }
      expect(w.problem(await grant(owner, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await revoke(owner, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(await holds(w.grace)).toBe(false);
      expect(w.problem(await grant(owner, '00000000-0000-7000-8000-0000000000ee').expect(404)).code).toBe('AGENT_NOT_FOUND');
      await w.http.put(`/v1/agents/${w.ada}/bulletin-publisher`).expect(401);
      await w.http.delete(`/v1/agents/${w.ada}/bulletin-publisher`).expect(401);
    });
  });

  describe('the platform admin mark', () => {
    const mark = (who: Headers, id: string) => w.as(w.http.put(`/v1/agents/${id}/platform-admin`), who);
    const unmark = (who: Headers, id: string) => w.as(w.http.delete(`/v1/agents/${id}/platform-admin`), who);
    const openTicket = async (): Promise<string> =>
      ((await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'My invoice is wrong', requester: { email: 'jane@acme.example.com' } }).expect(201)).body as { id: string }).id;
    const ticketIdsOf = async (who: Headers): Promise<string[]> => ((await w.as(w.http.get('/v1/tickets'), who).expect(200)).body as { items: Array<{ id: string }> }).items.map((i) => i.id);
    const isAdmin = async (id: string): Promise<boolean> => ((await w.as(w.http.get(`/v1/agents/${id}`), owner).expect(200)).body as { platformAdmin: boolean }).platformAdmin;

    it('grants it: 204 with nothing in the body, and the agent administers at once, with the same token (the token carries no roles, golden rule 9)', async () => {
      await w.as(w.http.get('/v1/agents'), w.agent(w.ada)).expect(403);
      const res = await mark(owner, w.ada).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect(await isAdmin(w.ada)).toBe(true);
      await w.as(w.http.get('/v1/agents'), w.agent(w.ada)).expect(200);
    });

    it('takes it away from another platform admin, who is refused at once; the mark adds no ticket to who held it (ADR-0017)', async () => {
      const ticketId = await openTicket();
      await mark(owner, w.ada).expect(204);
      expect(await ticketIdsOf(w.agent(w.ada))).toEqual([ticketId]); // ada reads the tickets of her team...
      await unmark(w.agent(w.ada), w.root).expect(204);
      expect(((await w.as(w.http.get(`/v1/agents/${w.root}`), w.agent(w.ada)).expect(200)).body as { platformAdmin: boolean }).platformAdmin).toBe(false);
      await w.as(w.http.get('/v1/agents'), owner).expect(403); // root's own token: it is loaded at every request
      expect(await ticketIdsOf(w.agent(w.ada))).toEqual([ticketId]); // ...before the mark, with it and after the other admin lost theirs
    });

    // ADR-0017: the platform mark administers, it does not read tickets. `root` holds no role anywhere, so it is the admin without a membership.
    it('gives a platform admin without a membership no ticket: the list is empty and a ticket of the world is not found', async () => {
      const ticketId = await openTicket();
      expect(((await w.as(w.http.get(`/v1/agents/${w.root}`), owner).expect(200)).body as { memberships: unknown[] }).memberships).toEqual([]);
      expect(await isAdmin(w.root)).toBe(true);
      expect(await ticketIdsOf(owner)).toEqual([]);
      await w.as(w.http.get(`/v1/tickets/${ticketId}`), owner).expect(404);
      expect(await ticketIdsOf(w.agent(w.ada))).toEqual([ticketId]); // the ticket exists: the empty list is the scope, not an empty world
    });

    it('is idempotent both ways: nothing is written for what already holds', async () => {
      await mark(owner, w.ada).expect(204);
      await unmark(owner, w.sam).expect(204); // not an admin: nothing to take away
      await w.dispatcher.drain();
      const events = await w.count('outbox');
      await mark(owner, w.ada).expect(204);
      await unmark(owner, w.sam).expect(204);
      expect(await w.count('outbox')).toBe(events);
    });

    it('audits the grant and the removal with the ids and the acting admin, and nothing else', async () => {
      await mark(owner, w.ada).expect(204);
      await unmark(w.agent(w.ada), w.root).expect(204);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Agent', w.ada)).filter((e) => e.eventType.startsWith('identity.platform-admin'));
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([['identity.platform-admin-granted', { agentId: w.ada }, { type: 'AGENT', id: w.root }]]);
      expect((await w.audit.listByAggregate('Agent', w.root)).filter((e) => e.eventType === 'identity.platform-admin-revoked').map((e) => [e.facts, e.actor])).toEqual([[{ agentId: w.root }, { type: 'AGENT', id: w.ada }]]);
    });

    // ADR-0026: nobody changes their own mark: a platform admin cannot give it back to themselves after losing it, nor drop it.
    it('refuses a platform admin that changes their own mark (403 SELF_ADMINISTRATION_NOT_ALLOWED), whatever the spelling of their id, writing nothing', async () => {
      const events = await w.count('outbox');
      expect(w.problem(await mark(owner, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await unmark(owner, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(await w.count('outbox')).toBe(events);
      expect(await isAdmin(w.root)).toBe(true);
    });

    it('answers 404 AGENT_NOT_FOUND for an agent that does not exist or is not an id, without repeating it', async () => {
      for (const id of ['00000000-0000-7000-8000-0000000000ee', 'ada%40example.test']) {
        const res = await mark(owner, id).expect(404);
        expect(w.problem(res).code).toBe('AGENT_NOT_FOUND');
        expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
        expect(w.problem(await unmark(owner, id).expect(404)).code).toBe('AGENT_NOT_FOUND');
      }
    });

    it('refuses every agent that is not a platform admin (a PRODUCT_ADMIN included): INSUFFICIENT_ROLE before anything is looked up', async () => {
      for (const who of await outsiders()) {
        expect(w.problem(await mark(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect(w.problem(await unmark(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect((await mark(who, '00000000-0000-7000-8000-0000000000ee').expect(403)).status).toBe(403);
      }
      expect(await isAdmin(w.grace)).toBe(false);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await mark(await w.customer(), w.ada).expect(401);
      await unmark(w.service(w.serviceKeyA), w.ada).expect(401);
      await w.http.put(`/v1/agents/${w.ada}/platform-admin`).expect(401);
      await w.http.delete(`/v1/agents/${w.ada}/platform-admin`).expect(401);
      expect(await isAdmin(w.ada)).toBe(false);
    });
  });

  describe('deactivating an agent (offboarding, ADR-0017)', () => {
    const deactivate = (who: Headers, id: string) => w.as(w.http.post(`/v1/agents/${id}/deactivation`), who);

    it('deactivates: 204 with nothing in the body, the agent is listed as inactive and its token stops working at once', async () => {
      await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200);
      const res = await deactivate(owner, w.ada).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect((await w.as(w.http.get(`/v1/agents/${w.ada}`), owner).expect(200)).body).toMatchObject({ id: w.ada, active: false });
      const refused = await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(401); // the same token: the agent is loaded at every request
      expect(w.problem(refused)).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    });

    it('takes the agent out of its teams once the event is handled, and audits the deactivation with the acting admin', async () => {
      expect(await w.teamIdsOf(w.ada)).toEqual([w.helpDeskA]);
      await deactivate(owner, w.ada).expect(204);
      await w.dispatcher.drain();
      expect(await w.teamIdsOf(w.ada)).toEqual([]);
      expect((await w.audit.listByAggregate('Agent', w.ada)).filter((e) => e.eventType === 'identity.agent-deactivated').map((e) => [e.facts, e.actor])).toEqual([[{ agentId: w.ada }, { type: 'AGENT', id: w.root }]]);
    });

    it('is idempotent: deactivating an inactive agent writes nothing', async () => {
      await deactivate(owner, w.ada).expect(204);
      await w.dispatcher.drain();
      const events = await w.count('outbox');
      await deactivate(owner, w.ada).expect(204);
      expect(await w.count('outbox')).toBe(events);
    });

    it('lets a platform admin deactivate another platform admin while one remains active (ADR-0026)', async () => {
      await w.as(w.http.put(`/v1/agents/${w.ada}/platform-admin`), owner).expect(204);
      await deactivate(w.agent(w.ada), w.root).expect(204);
      await w.as(w.http.get('/v1/agents'), owner).expect(401); // root is out: its own token does not work any more
      await w.as(w.http.get('/v1/agents'), w.agent(w.ada)).expect(200);
    });

    // ADR-0026: nobody deactivates themselves. (The protection of the last admin is a rule of the use case: over HTTP the actor is an active admin and the target another
    // one, so at least two are active; `identity.e2e-spec.ts` runs it inside the real transaction.)
    it('refuses a platform admin that deactivates themselves (403 SELF_ADMINISTRATION_NOT_ALLOWED), writing nothing', async () => {
      const events = await w.count('outbox');
      expect(w.problem(await deactivate(owner, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
      expect(await w.count('outbox')).toBe(events);
      await w.as(w.http.get('/v1/agents'), owner).expect(200);
    });

    it('answers 404 AGENT_NOT_FOUND for an agent that does not exist or is not an id, without repeating it', async () => {
      for (const id of ['00000000-0000-7000-8000-0000000000ee', 'ada%40example.test']) {
        const res = await deactivate(owner, id).expect(404);
        expect(w.problem(res).code).toBe('AGENT_NOT_FOUND');
        expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
      }
    });

    it('refuses every agent that is not a platform admin (a PRODUCT_ADMIN included): INSUFFICIENT_ROLE before anything is looked up', async () => {
      for (const who of await outsiders()) {
        expect(w.problem(await deactivate(who, w.grace).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect((await deactivate(who, '00000000-0000-7000-8000-0000000000ee').expect(403)).status).toBe(403);
      }
      await w.as(w.http.get('/v1/tickets'), w.agent(w.grace)).expect(200); // still active
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await deactivate(await w.customer(), w.ada).expect(401);
      await deactivate(w.service(w.serviceKeyA), w.ada).expect(401);
      await w.http.post(`/v1/agents/${w.ada}/deactivation`).expect(401);
      await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200);
    });
  });

  // Product-owner decision (2026-10-16): the way back from offboarding, for the admin who deactivates. Access returns; the revoked sessions and the teams left do not.
  describe('reactivating an agent', () => {
    const deactivate = (who: Headers, id: string) => w.as(w.http.post(`/v1/agents/${id}/deactivation`), who);
    const reactivate = (who: Headers, id: string) => w.as(w.http.post(`/v1/agents/${id}/reactivation`), who);

    it('reactivates: 204 with nothing in the body, the agent is listed as active and works again; it rejoins no team; audited with the acting admin', async () => {
      await deactivate(owner, w.ada).expect(204);
      await w.dispatcher.drain();
      await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(401);
      const res = await reactivate(owner, w.ada.toUpperCase()).expect(204);
      expect([res.text, res.headers['content-type']]).toEqual(['', undefined]);
      expect((await w.as(w.http.get(`/v1/agents/${w.ada}`), owner).expect(200)).body).toMatchObject({ id: w.ada, active: true });
      await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).expect(200);
      await w.dispatcher.drain();
      expect(await w.teamIdsOf(w.ada)).toEqual([]);
      expect((await w.audit.listByAggregate('Agent', w.ada)).filter((e) => e.eventType === 'identity.agent-reactivated').map((e) => [e.facts, e.actor])).toEqual([[{ agentId: w.ada }, { type: 'AGENT', id: w.root }]]);
    });

    // R3-001: the identity of a deactivated agent is still theirs (the unique index covers every agent), so nobody else is linked to it meanwhile and the reactivated agent is the only one behind it.
    it('keeps the identity of a deactivated agent: linking it to another agent is 409 IDENTITY_ALREADY_LINKED, and the reactivated agent is its only holder', async () => {
      const [ada, grace] = await Promise.all(['Ada R', 'Grace R'].map(async (displayName) => expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName })).agentId));
      await w.as(w.http.post(`/v1/agents/${ada}/identities`), owner).send({ provider: 'google', subject: 'r3-001' }).expect(204);
      await deactivate(owner, ada!).expect(204);
      const refused = await w.as(w.http.post(`/v1/agents/${grace}/identities`), owner).send({ provider: 'google', subject: 'r3-001' }).expect(409);
      expect(w.problem(refused).code).toBe('IDENTITY_ALREADY_LINKED');
      await reactivate(owner, ada!).expect(204);
      const holders = await w.connection.collection('agents').find({ active: true, identities: { $elemMatch: { provider: 'google', subject: 'r3-001' } } }).toArray();
      expect(holders.map((doc) => doc['_id'])).toEqual([toBinary(ada!)]);
    });

    it('is idempotent: reactivating an active agent writes nothing', async () => {
      const events = await w.count('outbox');
      await reactivate(owner, w.ada).expect(204);
      expect(await w.count('outbox')).toBe(events);
    });

    it('answers 404 AGENT_NOT_FOUND for an agent that does not exist or is not an id, without repeating it', async () => {
      for (const id of ['00000000-0000-7000-8000-0000000000ee', 'ada%40example.test']) {
        const res = await reactivate(owner, id).expect(404);
        expect(w.problem(res).code).toBe('AGENT_NOT_FOUND');
        expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
      }
    });

    it('refuses every agent that is not a platform admin (a PRODUCT_ADMIN included): INSUFFICIENT_ROLE before anything is looked up', async () => {
      const { agentId: leaver } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Leaver' }));
      await deactivate(owner, leaver).expect(204);
      for (const who of await outsiders()) {
        expect(w.problem(await reactivate(who, leaver).expect(403)).code).toBe('INSUFFICIENT_ROLE');
        expect((await reactivate(who, '00000000-0000-7000-8000-0000000000ee').expect(403)).status).toBe(403);
      }
      expect((await storedAgent(leaver))?.['active']).toBe(false);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await reactivate(await w.customer(), w.ada).expect(401);
      await reactivate(w.service(w.serviceKeyA), w.ada).expect(401);
      await w.http.post(`/v1/agents/${w.ada}/reactivation`).expect(401);
    });
  });

  // ADR-0026: nobody administers themselves, and another spelling of one's own id is still one's own. The admin is stored under an id with letters in it, so that its upper
  // case really is another text (the ids of the world are counters, which have a letter only sometimes).
  it('bans every self administration whatever the spelling of the admin\'s own id: roles, mark and deactivation, writing nothing', async () => {
    const self = await storeAgent(w.app, LETTERED_ADMIN, { tenantAdmin: true });
    const as = LETTERED_ADMIN.toUpperCase();
    await w.dispatcher.drain();
    const events = await w.count('outbox');
    const attempts = [
      () => w.as(w.http.put(`/v1/agents/${as}/roles/${w.productA}`), self).send({ role: 'PRODUCT_ADMIN' }),
      () => w.as(w.http.delete(`/v1/agents/${as}/roles/${w.productA}`), self),
      () => w.as(w.http.put(`/v1/agents/${as}/platform-admin`), self),
      () => w.as(w.http.delete(`/v1/agents/${as}/platform-admin`), self),
      () => w.as(w.http.post(`/v1/agents/${as}/deactivation`), self),
      () => w.as(w.http.post(`/v1/agents/${as}/reactivation`), self),
    ];
    for (const attempt of attempts) expect(w.problem(await attempt().expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
    expect(await w.count('outbox')).toBe(events);
    await w.as(w.http.get('/v1/agents'), self).expect(200); // still an active platform admin
  });

  it('keeps the agent that links an identity out of the way of the rest: the use cases are the ones the seed and the tests use', async () => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Via use case' }));
    expectOk(await w.app.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: 'via-use-case' }));
    await link(owner, agentId, { provider: 'google', subject: 'via-use-case' }).expect(409); // the same store, whichever way in
  });
});
