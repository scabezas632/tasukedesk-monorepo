import { readFileSync } from 'node:fs';
import { agentSchema, knowledgeProductListSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, UNKNOWN, admin, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const document = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, unknown>> };
/** Every read of the API, from the published document, so a route added later is walked too. The event streams and redirects of sign-in carry no ticket. */
const READS = Object.entries(document.paths).filter(([, operations]) => 'get' in operations).map(([path]) => path);

/**
 * ADR-0170 §9 through the real app: a role in Dojo is granted apart from the one in Desk, by the organization's administrator, and whoever holds only a Dojo role never sees a
 * ticket. The walk asks EVERY read of the API with the ids of a real ticket; the same walk as a member of the help desk finds the ticket, which proves it looks where tickets are.
 */
describe('a role in Dojo through the app (ADR-0170 §9)', () => {
  const w = ticketingWorld();
  let writer = '';
  let as: Headers;
  let owner: Headers;

  beforeEach(async () => {
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    owner = w.agent(w.root);
    writer = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Wanda Writer' })).agentId;
    as = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(writer, TEST_TENANT_ID)).accessToken}` };
  });

  const grant = (who: Headers, role: unknown, productId = w.productA, agentId = writer) => w.as(w.http.put(`/v1/agents/${agentId}/knowledge-roles/${productId}`), who).send({ role });
  const revoke = (who: Headers, productId = w.productA) => w.as(w.http.delete(`/v1/agents/${writer}/knowledge-roles/${productId}`), who);

  it('is granted, changed, listed, audited and taken away, and applies at the next request', async () => {
    await grant(owner, 'AUTHOR').expect(204);
    await grant(owner, 'EDITOR').expect(204);
    const mine = await w.as(w.http.get('/v1/me'), as).expect(200);
    expect(mine.body).toMatchObject({ memberships: [], knowledgeMemberships: [{ productId: w.productA, role: 'EDITOR' }], teamIds: [] });

    const listed = await w.as(w.http.get('/v1/agents').query({ productId: w.productA, application: 'KNOWLEDGE' }), owner).expect(200);
    expect((listed.body as { items: unknown[] }).items.map((item) => agentSchema.parse(item))).toMatchObject([{ id: writer, memberships: [], knowledgeMemberships: [{ productId: w.productA, role: 'EDITOR' }] }]);
    const desk = await w.as(w.http.get('/v1/agents').query({ productId: w.productA }), owner).expect(200);
    expect((desk.body as { items: Array<{ id: string }> }).items.map((item) => item.id)).not.toContain(writer);

    const products = await w.as(w.http.get('/v1/knowledge/products'), as).expect(200);
    expect(knowledgeProductListSchema.parse(products.body)).toEqual({ items: [{ id: w.productA, name: 'Product AAA', active: true, access: 'EDITOR', academyName: null }], videos: false, captionGenerator: false });

    await revoke(owner).expect(204);
    expect((await w.as(w.http.get('/v1/knowledge/products'), as).expect(200)).body).toEqual({ items: [], videos: false, captionGenerator: false });
    expect(w.problem(await revoke(owner).expect(404)).code).toBe('MEMBERSHIP_NOT_FOUND');

    await w.dispatcher.drain();
    const entries = await w.connection.collection('audit_entries').find({ eventType: /^identity\.knowledge-role-/ }).sort({ _id: 1 }).toArray();
    expect(entries.map((entry) => entry['eventType'] as string).sort()).toEqual(['identity.knowledge-role-changed', 'identity.knowledge-role-granted', 'identity.knowledge-role-revoked']);
  });

  it('is only the organization administrator\'s to give, in a product that exists, with a role of Dojo', async () => {
    for (const outsider of [w.agent(w.ada), w.agent(w.sam), as]) {
      expect(w.problem(await grant(outsider, 'AUTHOR').expect(403)).code).toBe('INSUFFICIENT_ROLE');
      expect(w.problem(await revoke(outsider).expect(403)).code).toBe('INSUFFICIENT_ROLE');
    }
    expect(w.problem(await grant(owner, 'AUTHOR', w.productA, w.root).expect(403)).code).toBe('SELF_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await grant(owner, 'AUTHOR', UNKNOWN).expect(422)).code).toBe('INVALID_AGENT_DATA');
    await grant(owner, 'PRODUCT_ADMIN').expect(422);
    await grant({}, 'AUTHOR').expect(401);
    await w.as(w.http.get('/v1/knowledge/products'), await w.customer()).expect(401);
    await w.as(w.http.get('/v1/knowledge/products'), w.service(w.serviceKeyA)).expect(401);
  });

  it('answers the products of a Desk role as a reader, with the role in Dojo when there is one', async () => {
    const products = async (agentId: string) => (await w.as(w.http.get('/v1/knowledge/products'), w.agent(agentId)).expect(200)).body as { items: Array<{ access: string }> };
    expect((await products(w.ada)).items).toMatchObject([{ id: w.productA, access: 'READER' }]);
    await grant(owner, 'AUTHOR', w.productA, w.ada).expect(204);
    expect((await products(w.ada)).items).toMatchObject([{ id: w.productA, access: 'AUTHOR' }]);
    expect((await products(w.root)).items).toEqual([]); // the mark alone opens no product, here either
  });

  describe('with only a Dojo role, a ticket does not exist', () => {
    let ids: Record<string, string>;
    let number: string;

    beforeEach(async () => {
      await grant(owner, 'EDITOR').expect(204);
      const opened = await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201);
      const ticket = opened.body as { id: string; number: string };
      number = ticket.number;
      await w.as(w.http.post(`/v1/tickets/${ticket.id}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
      const stored = await w.stored(ticket.id);
      const contact = await w.connection.collection('contacts').findOne({});
      expect(stored).not.toBeNull();
      ids = { id: ticket.id, ticketId: ticket.id, dependentTicketId: ticket.id, productId: w.productA, teamId: w.helpDeskA, contactId: fromBinary(contact?.['_id'] as never), number: '1', version: '1' };
    });

    /** What of the ticket each read says to `who`: its number, its texts, or who wrote it. */
    const leaks = async (who: Headers): Promise<string[]> => {
      const found: string[] = [];
      for (const path of READS) {
        const url = path.replaceAll(/\{(\w+)\}/g, (_, name: string) => ids[name] ?? UNKNOWN);
        for (const query of [{}, { productId: w.productA }]) {
          const res = await w.as(w.http.get(url).query(query).redirects(0), who);
          expect(res.status, `${url} is a refusal, never a fault`).not.toBe(500);
          const said = `${res.text ?? ''}${JSON.stringify(res.body)}`;
          if ([number, SECRET_BODY, SECRET_NOTE, SECRET_EMAIL, SECRET_NAME].some((secret) => said.includes(secret))) found.push(path);
        }
      }
      return [...new Set(found)];
    };

    it('no read of the API says anything of it, while the help desk finds it with the same walk', async () => {
      expect(await leaks(w.agent(w.ada))).toEqual(expect.arrayContaining(['/v1/tickets', '/v1/tickets/{id}', '/v1/contacts']));
      expect(await leaks(as)).toEqual([]);
    });

    it('no search finds it and no command reaches it: it is a 404', async () => {
      const id = ids['id'] as string;
      const search = await w.as(w.http.post('/v1/tickets/search'), as).send({ q: 'Canary' });
      expect([search.status, search.body]).toMatchObject([200, { items: [] }]);
      const commands: Array<[string, 'post' | 'put', object]> = [
        [`/v1/tickets/${id}/notes`, 'post', { body: 'x' }],
        [`/v1/tickets/${id}/replies`, 'post', { body: 'x' }],
        [`/v1/tickets/${id}/assignee`, 'put', { agentId: writer }],
        [`/v1/tickets/${id}/priority`, 'put', { priority: 'HIGH' }],
        [`/v1/tickets/${id}/discard`, 'post', { reason: 'SPAM' }],
      ];
      for (const [path, method, body] of commands) expect([path, (await w.as(w.http[method](path), as).send(body)).status]).toEqual([path, 404]);
    });
  });
});
