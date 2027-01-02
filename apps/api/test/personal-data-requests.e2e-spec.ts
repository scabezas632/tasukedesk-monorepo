import { randomUUID } from 'node:crypto';
import { correctionPreviewSchema, disclosurePreviewSchema, erasurePreviewSchema, expiredCopiesSchema, foundPersonSchema, freezePreviewSchema, frozenContactPageSchema, internalTextsSchema, personalDataRequestOpenedSchema, personalDataRequestPageSchema, personalDataRequestSchema } from '@tasuke/contracts';
import type { PersonalDataRequest } from '@tasuke/contracts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { readZip } from '../src/privacy/infrastructure/data-file/__tests__/zip-reader.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, START, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const entriesOf = (zip: Buffer): ReadonlyMap<string, string> => new Map(readZip(zip).map(({ name, data }) => [name, data.toString('utf8')]));

/** What people ask about their own data through the real app (ADR-0191 §1, §2). What another organization sees and changes is `cross-tenant-routes`. */
describe('the requests about personal data through the app: /v1/privacy/requests', () => {
  const world = configurationWorld({ scheduler: { enabled: false } });
  const { w } = world;
  const requests = '/v1/privacy/requests';
  const today = START.toISOString().slice(0, 10); // by the clock of the app, not the real one
  let agentId: string;
  let officer: Headers;
  const signIn = async (): Promise<void> => {
    officer = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  };

  beforeEach(async () => {
    await w.connection.collection('personal_data_requests').deleteMany({});
    ({ agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Privacy Officer' })));
    await w.as(w.http.put(`/v1/agents/${agentId}/privacy-officer`), world.owner).expect(204);
    await signIn();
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

  it('lets only the officer see and settle what could not be removed outside of the expired tickets', async () => {
    const copies = '/v1/privacy/retention/external-copies';
    const list = await w.as(w.http.get(copies), officer).expect(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(expiredCopiesSchema.parse(list.body)).toEqual({ items: [] });
    for (const call of [() => w.http.post(`${copies}/LINEAR/DISCONNECTED/retry`), () => w.http.put(`${copies}/LINEAR/DISCONNECTED`).send({ ids: [randomUUID()] })]) {
      await w.as(call(), officer).expect(204);
      await w.as(call(), world.owner).expect(403);
      await call().expect(401);
    }
    await w.as(w.http.get(copies), world.owner).expect(403);
    await w.as(w.http.put(`${copies}/LINEAR/BECAUSE`).send({ ids: [randomUUID()] }), officer).expect(422);
    await w.as(w.http.put(`${copies}/LINEAR/DISCONNECTED`).send({ ids: [] }), officer).expect(422); // never «all of them»
  });

  it('takes off the list a copy of an expired ticket that somebody erased there', async () => {
    const copies = '/v1/privacy/retention/external-copies';
    const [id, ticketId] = [randomUUID(), randomUUID()];
    const stopped = { requestId: null, destination: 'LINEAR', ticketNumber: 'CAN-9', place: 'ENG-9', url: 'https://linear.app/canary/issue/ENG-9', trace: { ticketId }, deleteIssue: false, state: 'STOPPED', reason: 'DISCONNECTED', round: 1, createdAt: START };
    await w.connection.collection('external_removals').insertOne({ _id: toBinary(id), tenantId: toBinary(TEST_TENANT_ID), ticketId: toBinary(ticketId), ...stopped } as never);
    const list = async () => expiredCopiesSchema.parse((await w.as(w.http.get(copies), officer).expect(200)).body).items;

    expect(await list()).toEqual([{ destination: 'LINEAR', reason: 'DISCONNECTED', count: 1, copies: [{ id, ticketId, ticketNumber: 'CAN-9', place: 'ENG-9', url: stopped.url }] }]);
    await w.as(w.http.put(`${copies}/LINEAR/NOT_ALLOWED`).send({ ids: [id] }), officer).expect(204);
    expect(await list()).toHaveLength(1); // it stopped for another reason
    await w.as(w.http.put(`${copies}/LINEAR/DISCONNECTED`).send({ ids: [id] }), officer).expect(204);
    expect(await list()).toEqual([]);
    expect(await w.connection.collection('external_removals').countDocuments({})).toBe(0);
  });

  it('erases the person a day after it is confirmed, and nothing says who they were any more', async () => {
    const customer = await w.customer();
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const id = await open({ kind: 'ERASURE', name: SECRET_NAME, email: SECRET_EMAIL, identityCheck: 'REGISTERED_EMAIL' });
    const { contacts } = foundPersonSchema.parse((await w.as(w.http.post(`${requests}/${id}/person-search`), officer).send({}).expect(200)).body);
    await w.as(w.http.put(`${requests}/${id}/person`), officer).send({ contactIds: contacts.map(({ contactId }) => contactId), copyAddresses: [] }).expect(204);

    const confirmation = `${requests}/${id}/erasure/confirmation`;
    const confirm = (status: number, number = 'PRI-1', choice: { issues?: 'DELETE' } = {}) => w.as(w.http.post(confirmation), officer).send({ number, ...choice }).expect(status);
    expect(w.problem(await confirm(409)).code).toBe('PERSONAL_DATA_ERASURE_BLOCKED');
    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    await confirm(422, 'PRI-9');
    await w.as(w.http.post(confirmation), world.owner).send({ number: 'PRI-1' }).expect(403);
    await confirm(204, 'PRI-1', { issues: 'DELETE' });
    expect((await read(id)).run?.issues).toBe('DELETE');
    await w.as(w.http.delete(confirmation), officer).expect(204);
    expect((await read(id)).run).toBeNull();
    await confirm(204);
    expect(await read(id)).toMatchObject({ run: { confirmedBy: { displayName: 'Privacy Officer' }, issues: 'EMPTY', startedAt: null, counts: null } });
    expect(w.problem(await w.as(w.http.post(`${requests}/${id}/erasure/retry`), officer).expect(409)).code).toBe('PERSONAL_DATA_ERASURE_NOT_STOPPED');

    const runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    await runner.runDue();
    expect((await read(id)).run?.startedAt).toBeNull(); // not before its time
    w.clock.advance({ minutes: 24 * 60 });
    await signIn(); // a day later
    await runner.runDue();
    const { run } = await read(id);
    expect(run).toMatchObject({ counts: { tickets: 1, inCopy: 0, texts: 0 }, external: [] });
    await w.as(w.http.put(`${requests}/${id}/external-copies/SLACK`), officer).expect(422); // nothing was copied there
    await w.as(w.http.put(`${requests}/${id}/external-copies/FAX`), officer).expect(422);
    await w.as(w.http.post(`${requests}/${id}/external-copies/SLACK/retry`), officer).expect(422);
    expect(run?.steps.map(({ state }) => state)).toEqual(run?.steps.map(() => 'DONE'));
    expect(run?.finishedAt).not.toBeNull();
    expect(w.problem(await w.as(w.http.delete(confirmation), officer).expect(409)).code).toBe('PERSONAL_DATA_ERASURE_STARTED');
    await w.as(w.http.post(`${requests}/${id}/answer`), officer).expect(204);

    for (const { collectionName } of await w.connection.db!.collections()) {
      const kept = JSON.stringify(await w.connection.collection(collectionName).find({}).toArray());
      expect(kept, collectionName).not.toMatch(/canary/i);
    }
    expect(await w.connection.collection('tickets').countDocuments({})).toBe(1); // the ticket stays, for the statistics
  });

  it('gives somebody a file with what is kept of them, without the internal notes, and deletes it when the request closes', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: 'She seems to be right' }).expect(201);
    const id = await open({ name: SECRET_NAME, email: SECRET_EMAIL, identityCheck: 'REGISTERED_EMAIL' });
    const ask = (status: number) => w.as(w.http.post(`${requests}/${id}/file`), officer).send({ language: 'en' }).expect(status);
    expect(w.problem(await ask(409)).code).toBe('PERSONAL_DATA_PERSON_NOT_MARKED');
    const { contacts } = foundPersonSchema.parse((await w.as(w.http.post(`${requests}/${id}/person-search`), officer).send({}).expect(200)).body);
    await w.as(w.http.put(`${requests}/${id}/person`), officer).send({ contactIds: contacts.map(({ contactId }) => contactId), copyAddresses: [] }).expect(204);

    const preview = await w.as(w.http.get(`${requests}/${id}/disclosure`), officer).expect(200);
    expect(preview.headers['cache-control']).toBe('no-store');
    expect(disclosurePreviewSchema.parse(preview.body)).toMatchObject({ contacts: [{ email: SECRET_EMAIL }], tickets: [{ id: ticketId, internal: 1 }], withheld: 1, extract: '' });
    const texts = await w.as(w.http.get(`${requests}/${id}/internal-texts/${ticketId}`), officer).expect(200);
    expect(internalTextsSchema.parse(texts.body).items).toMatchObject([{ kind: 'NOTE', text: 'She seems to be right' }]);
    await w.as(w.http.put(`${requests}/${id}/extract`), officer).send({ text: 'The team agreed with you.' }).expect(204);

    const contents = () => w.connection.collection('attachment_contents.files').countDocuments({});
    const others = await contents(); // the register of the erasures that were carried out is kept there too
    await ask(204);
    const download = () => w.as(w.http.get(`${requests}/${id}/file`), officer).buffer(true).parse((answer, done) => {
      const parts: Buffer[] = [];
      answer.on('data', (part: Buffer) => parts.push(part));
      answer.on('end', () => done(null, Buffer.concat(parts)));
    });
    expect((await read(id)).file).toMatchObject({ state: 'PREPARING', language: 'en', askedBy: { displayName: 'Privacy Officer' }, downloads: 0 });
    await w.as(w.http.get(`${requests}/${id}/file`), officer).expect(409);
    const runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    await runner.runDue();
    const { file } = await read(id);
    expect(file).toMatchObject({ state: 'READY', counts: { tickets: 1, messages: 1, files: 0, withheld: 1 } });
    expect(await contents()).toBe(others + 1);
    const taken = await download().expect(200);
    expect(taken.headers).toMatchObject({ 'content-disposition': 'attachment; filename="personal-data-PRI-1.zip"', 'content-length': String(file!.size), 'cache-control': 'private, no-store' });
    const entries = entriesOf(taken.body as Buffer);
    expect([...entries.keys()].sort()).toEqual(['data.json', 'index.html']);
    for (const text of entries.values()) {
      expect(text).toContain(SECRET_BODY);
      expect(text).toContain('The team agreed with you.');
      expect(text).not.toContain('She seems to be right');
    }
    expect((await read(id)).file?.downloads).toBe(1);
    await w.as(w.http.get(`${requests}/${id}/file`), world.owner).expect(403);

    await w.as(w.http.post(`${requests}/${id}/answer`), officer).expect(204);
    await runner.runDue();
    expect(await read(id)).toMatchObject({ person: null, file: { state: 'DELETED', downloads: 1 } });
    expect(JSON.stringify(await w.connection.collection('personal_data_requests').find({}).toArray())).not.toMatch(/canary|agreed/i);
    expect(await contents()).toBe(others);
  });

  it('freezes the data of somebody except the ticket they accept, and unfreezes them once they were told (ADR-0191 §5)', async () => {
    const ticket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const [goesOn, stops] = [await ticket(), await ticket()];
    const id = await open({ kind: 'RESTRICTION', name: SECRET_NAME, email: SECRET_EMAIL, identityCheck: 'REGISTERED_EMAIL' });
    const { contacts } = foundPersonSchema.parse((await w.as(w.http.post(`${requests}/${id}/person-search`), officer).send({}).expect(200)).body);
    const contactId = contacts[0]!.contactId;
    await w.as(w.http.put(`${requests}/${id}/person`), officer).send({ contactIds: [contactId], copyAddresses: [] }).expect(204);
    await w.as(w.http.put(`${requests}/${id}/accepted-tickets/${goesOn}`), officer).expect(204);
    const preview = await w.as(w.http.get(`${requests}/${id}/freeze`), officer).expect(200);
    expect(preview.headers['cache-control']).toBe('no-store');
    expect(freezePreviewSchema.parse(preview.body)).toMatchObject({ contacts: [{ email: SECRET_EMAIL }], open: [{ id: stops, accepted: false }, { id: goesOn, accepted: true }], counts: { tickets: 1, goingOn: 1 } });
    expect(w.problem(await w.as(w.http.post(`${requests}/${id}/answer`), officer).expect(409)).code).toBe('PERSONAL_DATA_FREEZE_NOT_DONE');
    await w.as(w.http.post(`${requests}/${id}/freeze`), officer).expect(204);
    expect((await read(id)).frozen).toMatchObject({ tickets: 1, goingOn: 1, by: { displayName: 'Privacy Officer' } });
    const frozen = '/v1/privacy/frozen-contacts';
    await w.as(w.http.post(`${frozen}/${contactId}/unfreeze`), officer).send({ personTold: true }).expect(204); // by mistake, with the request open
    expect((await read(id)).frozen).toBeNull();
    await w.as(w.http.post(`${requests}/${id}/freeze`), officer).expect(204);
    expect((await read(id)).frozen).toMatchObject({ tickets: 1, goingOn: 1 });

    const readBy = async (ticketId: string) => JSON.stringify((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body);
    expect(await readBy(stops)).toContain('"contentWithheld":true');
    expect(await readBy(stops)).not.toMatch(new RegExp(`${SECRET_BODY}|${SECRET_NAME}|${SECRET_EMAIL}`));
    expect(await readBy(goesOn)).toContain(SECRET_BODY);
    expect(w.problem(await w.as(w.http.post(`/v1/tickets/${stops}/notes`), w.agent(w.ada)).send({ body: 'A note' }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');

    await w.as(w.http.post(`${requests}/${id}/answer`), officer).expect(204); // the request closes, and the data stay frozen
    const list = await w.as(w.http.get(frozen), officer).expect(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(frozenContactPageSchema.parse(list.body).items).toMatchObject([{ contactId, email: SECRET_EMAIL }]);
    await w.as(w.http.get(frozen), world.owner).expect(403);
    await w.as(w.http.post(`${frozen}/${contactId}/unfreeze`), officer).send({ personTold: false }).expect(422);
    await w.as(w.http.post(`${frozen}/${contactId}/unfreeze`), officer).send({ personTold: true }).expect(204);
    expect(await readBy(stops)).toContain(SECRET_BODY);
    await w.as(w.http.post(`/v1/tickets/${stops}/notes`), w.agent(w.ada)).send({ body: 'A note' }).expect(201);
    expect(w.problem(await w.as(w.http.post(`${frozen}/${contactId}/unfreeze`), officer).send({ personTold: true }).expect(404)).code).toBe('FROZEN_CONTACT_NOT_FOUND');
    await w.dispatcher.drain();
    const trail = await w.connection.collection('audit_entries').find({ eventType: { $in: ['privacy.request-frozen', 'privacy.request-unfrozen', 'contacts.contact-frozen', 'contacts.contact-unfrozen'] } }).toArray();
    expect(trail.map((entry): unknown => entry['eventType']).sort()).toEqual([
      ...['contacts.contact-frozen', 'contacts.contact-frozen', 'contacts.contact-unfrozen', 'contacts.contact-unfrozen'],
      ...['privacy.request-frozen', 'privacy.request-frozen', 'privacy.request-unfrozen'],
    ]);
    expect(JSON.stringify(trail)).not.toMatch(/canary/i);
  });

  it('corrects the name and the address of somebody, and the copy in each of their tickets (ADR-0191 §5)', async () => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const id = await open({ kind: 'RECTIFICATION', name: SECRET_NAME, email: SECRET_EMAIL, identityCheck: 'REGISTERED_EMAIL' });
    const { contacts } = foundPersonSchema.parse((await w.as(w.http.post(`${requests}/${id}/person-search`), officer).send({}).expect(200)).body);
    const contactId = contacts[0]!.contactId;
    await w.as(w.http.put(`${requests}/${id}/person`), officer).send({ contactIds: [contactId], copyAddresses: [] }).expect(204);
    const preview = await w.as(w.http.get(`${requests}/${id}/correction`), officer).expect(200);
    expect(preview.headers['cache-control']).toBe('no-store');
    expect(correctionPreviewSchema.parse(preview.body).contacts).toMatchObject([{ contactId, displayName: SECRET_NAME, email: SECRET_EMAIL, tickets: 1, products: [expect.any(String)] }]);
    const correct = (body: object, status: number) => w.as(w.http.post(`${requests}/${id}/correction`), officer).send({ contactId, ...body }).expect(status);
    await correct({}, 422);
    await correct({ contactId: UNKNOWN, name: 'Canary Right' }, 422);
    await correct({ name: 'Canary Right', email: 'right@canary.example.test' }, 204);
    expect((await read(id)).corrected).toMatchObject([{ fields: ['NAME', 'EMAIL'], tickets: 1, by: { displayName: 'Privacy Officer' } }]);
    expect(JSON.stringify((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body)).toContain('Canary Right');
    const stored = JSON.stringify([await w.connection.collection('contacts').find({}).toArray(), await w.connection.collection('tickets').find({}).toArray()]);
    expect(stored).toContain('right@canary.example.test');
    expect(stored).not.toMatch(new RegExp(`${SECRET_NAME}|${SECRET_EMAIL}`));
    await w.dispatcher.drain();
    const trail = JSON.stringify(await w.connection.collection('audit_entries').find({ eventType: 'privacy.request-corrected' }).toArray());
    expect(trail).toContain('NAME');
    expect(trail).not.toMatch(/canary/i);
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
