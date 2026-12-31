import { erasurePreviewSchema, foundPersonSchema, personalDataRequestOpenedSchema, personalDataRequestPageSchema, personalDataRequestSchema } from '@tasuke/contracts';
import type { PersonalDataRequest } from '@tasuke/contracts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** What people ask about their own data through the real app (ADR-0191 §1, §2). What another organization sees and changes is `cross-tenant-routes`. */
describe('the requests about personal data through the app: /v1/privacy/requests', () => {
  const world = configurationWorld({ scheduler: { enabled: false } });
  const { w } = world;
  const requests = '/v1/privacy/requests';
  const today = new Date().toISOString().slice(0, 10);
  let officer: Headers;

  beforeEach(async () => {
    await w.connection.collection('personal_data_requests').deleteMany({});
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Privacy Officer' }));
    await w.as(w.http.put(`/v1/agents/${agentId}/privacy-officer`), world.owner).expect(204);
    officer = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });

  const open = async (over: object = {}): Promise<string> => {
    const answer = await w.as(w.http.post(requests), officer).send({ kind: 'ACCESS', name: 'Ana Rojas', email: 'ana@canary.example.test', askedOn: today, ...over }).expect(201);
    return personalDataRequestOpenedSchema.parse(answer.body).id;
  };
  const read = async (id: string): Promise<PersonalDataRequest> => {
    const answer = await w.as(w.http.get(`${requests}/${id}`), officer).expect(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    return personalDataRequestSchema.parse(answer.body);
  };

  it('goes from the day somebody asks to the day it is answered, and then forgets who asked', async () => {
    const id = await open();
    expect(await read(id)).toMatchObject({ number: 'PRI-1', kind: 'ACCESS', person: { name: 'Ana Rojas', email: 'ana@canary.example.test' }, askedOn: today, openedBy: { displayName: 'Privacy Officer' } });
    expect(w.problem(await w.as(w.http.post(`${requests}/${id}/answer`), officer).expect(409)).code).toBe('PERSONAL_DATA_IDENTITY_NOT_CHECKED');
    await w.as(w.http.put(`${requests}/${id}/identity-check`), officer).send({ identityCheck: 'REGISTERED_EMAIL' }).expect(204);
    const { dueOn } = await read(id);
    await w.as(w.http.post(`${requests}/${id}/extension`), officer).send({ reason: 'COMPLEX' }).expect(204);
    expect((await read(id)).dueOn > dueOn).toBe(true);
    expect(w.problem(await w.as(w.http.post(`${requests}/${id}/extension`), officer).send({ reason: 'COMPLEX' }).expect(409)).code).toBe('PERSONAL_DATA_REQUEST_NOT_EXTENDABLE');
    await w.as(w.http.post(`${requests}/${id}/answer`), officer).expect(204);
    expect(await read(id)).toMatchObject({ person: null, outcome: { result: 'ANSWERED', by: { displayName: 'Privacy Officer' } } });
    expect(JSON.stringify(await w.connection.collection('personal_data_requests').find({}).toArray())).not.toMatch(/Rojas|ana@/);
  });

  it('lists the open ones apart from the closed ones', async () => {
    const [kept, rejected] = [await open(), await open({ kind: 'ERASURE' })];
    await w.as(w.http.post(`${requests}/${rejected}/rejection`), officer).send({ reason: 'IDENTITY_NOT_PROVEN' }).expect(204);
    const ids = async (query: string) => personalDataRequestPageSchema.parse((await w.as(w.http.get(`${requests}${query}`), officer).expect(200)).body).items.map((item) => item.id);
    expect([await ids(''), await ids('?state=CLOSED')]).toEqual([[kept], [rejected]]);
  });

  it('finds who asked, marks them, and says what an erasure would take before anybody confirms it', async () => {
    const ticket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const [first, second] = [await ticket(), await ticket()];
    const id = await open({ kind: 'ERASURE', name: undefined, email: SECRET_EMAIL });
    const search = async (body: object) => {
      const answer = await w.as(w.http.post(`${requests}/${id}/person-search`), officer).send(body).expect(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      return foundPersonSchema.parse(answer.body);
    };
    const { contacts } = await search({});
    expect(contacts).toMatchObject([{ displayName: SECRET_NAME, email: SECRET_EMAIL, tickets: 2 }]);
    expect((await search({ text: 'canary, jane' })).contacts).toEqual(contacts);
    expect((await search({ text: 'nobody' })).contacts).toEqual([]);

    const contactIds = contacts.map(({ contactId }) => contactId);
    await w.as(w.http.put(`${requests}/${id}/person`), officer).send({ contactIds: [UNKNOWN], copyAddresses: [] }).expect(422);
    await w.as(w.http.put(`${requests}/${id}/person`), officer).send({ contactIds, copyAddresses: [] }).expect(204);
    await w.as(w.http.put(`${requests}/${id}/kept-tickets/${UNKNOWN}`), officer).send({ reason: 'LEGAL_DUTY' }).expect(422);
    await w.as(w.http.put(`${requests}/${id}/kept-tickets/${first}`), officer).send({ reason: 'LEGAL_CLAIMS' }).expect(204);
    const preview = async () => erasurePreviewSchema.parse((await w.as(w.http.get(`${requests}/${id}/erasure`), officer).expect(200)).body);
    expect(await preview()).toMatchObject({
      contacts: [{ email: SECRET_EMAIL }],
      tickets: [{ id: second, open: true, kept: null }, { id: first, open: true, kept: 'LEGAL_CLAIMS' }],
      inCopy: [],
      counts: { tickets: 1, messages: 1, files: 0 },
      external: [{ destination: 'SLACK', copies: 0 }, { destination: 'LINEAR', copies: 0 }, { destination: 'GMAIL', copies: 0 }],
      blocked: true,
    });
    await w.as(w.http.delete(`${requests}/${id}/kept-tickets/${first}`), officer).expect(204);
    expect((await preview()).counts).toEqual({ tickets: 2, messages: 2, files: 0 });

    const other = await open();
    expect(w.problem(await w.as(w.http.get(`${requests}/${other}/erasure`), officer).expect(409)).code).toBe('PERSONAL_DATA_REQUEST_NOT_ERASURE');
    await w.as(w.http.get(`${requests}/${id}/erasure`), world.owner).expect(403);
  });

  it('is closed to everybody else, whoever administers the organization included', async () => {
    const id = await open();
    for (const headers of [world.owner, w.agent(w.ada), await world.agentWithoutRole()]) {
      expect(w.problem(await w.as(w.http.get(requests), headers).expect(403)).code).toBe('PERSONAL_DATA_NOT_ALLOWED');
      await w.as(w.http.get(`${requests}/${id}`), headers).expect(403);
      await w.as(w.http.post(`${requests}/${id}/rejection`), headers).send({ reason: 'WITHDRAWN' }).expect(403);
    }
    await w.http.get(requests).expect(401);
  });

  it('never says who asked in an event, in the audit trail or in a log', async () => {
    const logs = captureLogs();
    logs.start();
    onTestFinished(() => void vi.restoreAllMocks());
    const id = await open();
    await w.as(w.http.post(requests), officer).send({ kind: 'ACCESS', email: 'not an address ana@canary', askedOn: today }).expect(422);
    await w.as(w.http.post(`${requests}/${id}/rejection`), officer).send({ reason: 'WITHDRAWN' }).expect(204);
    await w.dispatcher.drain();
    const trail = await w.connection.collection('audit_entries').find({ aggregateType: 'PersonalDataRequest' }).toArray();
    expect(trail.map((entry): unknown => entry['eventType'])).toEqual(expect.arrayContaining(['privacy.request-opened', 'privacy.request-rejected']));
    const outbox = await w.connection.collection('outbox').find({ aggregateType: 'PersonalDataRequest' }).toArray();
    expect(JSON.stringify([trail, outbox])).not.toMatch(/Rojas|ana@/);
    logs.expectLive();
    expect(logs.lines.join('\n')).not.toMatch(/Rojas|ana@/);
  });
});
