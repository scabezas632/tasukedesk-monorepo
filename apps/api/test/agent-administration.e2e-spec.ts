import { Logger } from '@nestjs/common';
import { agentCreatedSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetPlatformAdmin } from '../src/identity/application/set-platform-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';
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
  const lines: string[] = [];

  beforeEach(async () => {
    expectOk(await w.app.get(SetPlatformAdmin).execute({ actor: admin, agentId: w.root, platformAdmin: true }));
    owner = w.agent(w.root);
    await w.dispatcher.drain();
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const register = (who: Headers, body: unknown) => w.as(w.http.post('/v1/agents'), who).send(body as object);
  const link = (who: Headers, id: string, body: unknown) => w.as(w.http.post(`/v1/agents/${id}/identities`), who).send(body as object);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId)).accessToken}` });
  const storedAgent = (id: string) => w.connection.collection('agents').findOne({ _id: toBinary(id) });
  const productAdmin = async (): Promise<Headers> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Product Admin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    return tokenOf(agentId);
  };
  const outsiders = async (): Promise<Headers[]> => [w.agent(w.ada), w.agent(w.sam), w.agent(w.grace), w.agent(w.bob), await productAdmin()];
  const nothingElsePersonal = async (): Promise<void> => {
    const everything = JSON.stringify([lines, await w.connection.collection('outbox').find().toArray(), await w.connection.collection('audit_entries').find().toArray()]);
    expect(everything).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_SUBJECT}|${SECRET_NAME}`));
  };

  describe('registering an agent', () => {
    it('creates the agent: 201 with its id, active, with no role and not a platform admin, and the personal data stays in the aggregate', async () => {
      const res = await register(owner, { displayName: `  ${SECRET_NAME} `, email: SECRET_EMAIL }).expect(201);
      expect(agentCreatedSchema.parse(res.body)).toEqual(res.body);
      const { id } = res.body as { id: string };
      expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${SECRET_EMAIL}|${SECRET_NAME}`)); // the answer is the id, nothing else
      expect(await storedAgent(id)).toMatchObject({ displayName: SECRET_NAME, email: SECRET_EMAIL, active: true, platformAdmin: false, memberships: [], identities: [] });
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
      const id = await registered();
      await link(owner, id.toUpperCase(), { provider: 'google', subject: 's-1' }).expect(204);
      expect(await storedAgent(id)).toMatchObject({ identities: [{ provider: 'google', subject: 's-1' }] });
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

  it('keeps the agent that links an identity out of the way of the rest: the use cases are the ones the seed and the tests use', async () => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Via use case' }));
    expectOk(await w.app.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: 'via-use-case' }));
    await link(owner, agentId, { provider: 'google', subject: 'via-use-case' }).expect(409); // the same store, whichever way in
  });
});
