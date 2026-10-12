import { randomBytes } from 'node:crypto';
import { mailboxListSchema } from '@tasuke/contracts';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StartMailboxPolling } from '../src/email/application/start-mailbox-polling.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Connection } from 'mongoose';
import { configurationWorld } from './support/configuration-world.js';
import { FakeGoogle } from './support/fake-google-server.js';
import type { Headers } from './support/ticketing-world.js';

const REDIRECT_URI = 'https://desk.acme.example.com/settings/mailboxes/callback';
const google = new FakeGoogle({ clientId: 'tasuke-client', clientSecret: 'tasuke-secret' });
const started = await google.start();

/** The support mailboxes over HTTP (ADR-0048 §2-3), connected through a fake of Google's consent and Gmail API: no real Google call. */
describe('email through the app: /v1/mailboxes', () => {
  const world = configurationWorld({
    gmail: { oauth: { clientId: 'tasuke-client', clientSecret: 'tasuke-secret', redirectUri: REDIRECT_URI }, endpoints: google.endpoints() },
    secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
  });
  const { w } = world;
  let admin: Headers;

  afterAll(async () => {
    await google.stop();
  });
  beforeEach(async () => {
    await Promise.all(['support_mailboxes', 'mailbox_connection_attempts'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    google.consentAs = undefined;
    admin = await world.productAdminOf(w.productA);
  });

  const register = (who: Headers, body: object) => w.as(w.http.post('/v1/mailboxes'), who).send(body);
  const list = async (who: Headers) => mailboxListSchema.parse((await w.as(w.http.get('/v1/mailboxes'), who).expect(200)).body).items;
  /** The browser at Google's consent screen: it signs in as the mailbox (or `consentAs`) and Google sends it back to the panel with a code. */
  const consent = async (who: Headers, mailboxId: string): Promise<{ state: string; code: string }> => {
    const { authorizationUrl } = (await w.as(w.http.post(`/v1/mailboxes/${mailboxId}/connection`), who).expect(200)).body as { authorizationUrl: string };
    expect(authorizationUrl.startsWith(`${started}/o/oauth2/v2/auth?`)).toBe(true);
    const back = await fetch(authorizationUrl, { redirect: 'manual' });
    const location = new URL(back.headers.get('location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    return { state: location.searchParams.get('state') ?? '', code: location.searchParams.get('code') ?? '' };
  };

  it('registers the mailbox of a product, connects it by its own consent and disconnects it, audited without the address or the token', async () => {
    const { id } = (await register(admin, { address: 'Soporte@acme.example.com', productId: w.productA }).expect(201)).body as { id: string };
    expect(await list(admin)).toEqual([expect.objectContaining({ id, address: 'soporte@acme.example.com', productId: w.productA, isDefault: false, plusAddressing: false, mode: 'ACTIVE', status: 'NOT_CONNECTED' })]);

    const answer = await consent(admin, id);
    expect((await w.as(w.http.post('/v1/mailbox-connections'), admin).send(answer).expect(200)).body).toEqual({ mailboxId: id });
    const [connected] = await list(admin);
    expect(connected).toMatchObject({ status: 'CONNECTED', disconnectReason: null });
    expect(JSON.stringify(await w.connection.collection('support_mailboxes').findOne({}))).not.toMatch(/1\/\/refresh/); // sealed

    await w.as(w.http.delete(`/v1/mailboxes/${id}/connection`), admin).expect(204);
    expect((await list(admin))[0]).toMatchObject({ status: 'DISCONNECTED', disconnectReason: 'BY_ADMIN' });
    expect(google.requests.some((request) => request.path === '/revoke')).toBe(true);

    const outbox = await w.connection.collection('outbox').find({ type: /^email\./ }).toArray();
    expect(outbox.map((row) => String(row['type']))).toEqual(['email.mailbox-registered', 'email.mailbox-connected', 'email.mailbox-disconnected']);
    expect(JSON.stringify(outbox)).not.toMatch(/acme|refresh/);
  });

  it('answers 503 when Google cannot redeem the code, revokes nothing it never got, and a new attempt connects', async () => {
    const { id } = (await register(admin, { address: 'soporte@acme.example.com', productId: w.productA }).expect(201)).body as { id: string };
    const first = await consent(admin, id);
    google.failNext('POST', /\/token$/, 503);
    expect(w.problem(await w.as(w.http.post('/v1/mailbox-connections'), admin).send(first).expect(503)).code).toBe('MAILBOX_PROVIDER_UNAVAILABLE');
    expect((await list(admin))[0]?.status).toBe('NOT_CONNECTED');
    const second = await consent(admin, id);
    await w.as(w.http.post('/v1/mailbox-connections'), admin).send(second).expect(200);
    expect((await list(admin))[0]?.status).toBe('CONNECTED');
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ dedupeKey: `email.poll-mailbox:${id}` })).toBe(1); // polling started with the connection
  });

  it('rolls the connection back with its poller when starting the poller fails: never a connected mailbox without one, and the grant is revoked', async () => {
    const { id } = (await register(admin, { address: 'soporte@acme.example.com', productId: w.productA }).expect(201)).body as { id: string };
    const polling = w.app.get(StartMailboxPolling);
    const original = polling.execute.bind(polling);
    const spy = vi.spyOn(polling, 'execute').mockImplementationOnce(async (connected) => {
      await original(connected); // its writes happen, and must be rolled back with the connection
      throw new Error('the scheduler is down');
    });
    const answer = await consent(admin, id);
    const revokedBefore = google.requests.filter((request) => request.path === '/revoke').length;
    await w.as(w.http.post('/v1/mailbox-connections'), admin).send(answer).expect(500);
    spy.mockRestore();
    expect((await list(admin))[0]?.status).toBe('NOT_CONNECTED');
    expect(await w.connection.collection('scheduled_tasks').countDocuments({ dedupeKey: `email.poll-mailbox:${id}` })).toBe(0);
    expect(await w.connection.collection('mailbox_sync').countDocuments({ _id: toBinary(id) as never })).toBe(0);
    expect(google.requests.filter((request) => request.path === '/revoke').length).toBe(revokedBefore + 1);
  });

  it('refuses the consent of another account than the mailbox, and a state used twice', async () => {
    const { id } = (await register(admin, { address: 'soporte@acme.example.com', productId: w.productA }).expect(201)).body as { id: string };
    google.consentAs = 'ana@acme.example.com';
    const answer = await consent(admin, id);
    const refused = await w.as(w.http.post('/v1/mailbox-connections'), admin).send(answer).expect(422);
    expect(w.problem(refused).code).toBe('MAILBOX_CONNECTION_FAILED');
    expect(JSON.stringify(refused.body)).not.toContain('ana@');
    expect(w.problem(await w.as(w.http.post('/v1/mailbox-connections'), admin).send(answer).expect(422)).code).toBe('MAILBOX_CONNECTION_FAILED');
    expect((await list(admin))[0]?.status).toBe('NOT_CONNECTED');
  });

  it('keeps an address unique in the installation and a mailbox per product, and the default mailbox for the organization administrator', async () => {
    await register(admin, { address: 'soporte@acme.example.com', productId: w.productA }).expect(201);
    expect(w.problem(await register(world.owner, { address: 'soporte@acme.example.com', productId: w.productB }).expect(409)).code).toBe('MAILBOX_ADDRESS_TAKEN');
    expect(w.problem(await register(admin, { address: 'otro@acme.example.com', productId: w.productA }).expect(409)).code).toBe('MAILBOX_ALREADY_EXISTS');
    expect(w.problem(await register(admin, { address: 'contacto@acme.example.com', productId: null }).expect(403)).code).toBe('MAILBOX_ADMINISTRATION_NOT_ALLOWED');
    await register(world.owner, { address: 'contacto@acme.example.com', productId: null }).expect(201);
    expect((await list(world.owner)).map((row) => row.isDefault)).toEqual([false, true]);
    expect((await list(admin)).map((row) => row.address)).toEqual(['soporte@acme.example.com']);
  });

  it('is no business of an agent or a supervisor, and needs an agent at all', async () => {
    for (const who of [w.agent(w.ada), w.agent(w.sam)]) expect(w.problem(await w.as(w.http.get('/v1/mailboxes'), who).expect(403)).code).toBe('MAILBOX_ADMINISTRATION_NOT_ALLOWED');
    await w.http.get('/v1/mailboxes').expect(401);
    const { id } = (await register(admin, { address: 'soporte@acme.example.com', productId: w.productA }).expect(201)).body as { id: string };
    expect(w.problem(await w.as(w.http.post(`/v1/mailboxes/${id}/connection`), w.agent(w.sam)).expect(404)).code).toBe('MAILBOX_NOT_FOUND');
  });

  it('registers a mailbox READ_ONLY, shows its mode and switches it (decision of 2026-10-12)', async () => {
    const { id } = (await register(admin, { address: 'soporte@acme.example.com', productId: w.productA, mode: 'READ_ONLY' }).expect(201)).body as { id: string };
    expect((await list(admin))[0]).toMatchObject({ id, mode: 'READ_ONLY' });
    await w.as(w.http.put(`/v1/mailboxes/${id}`), admin).send({ aliases: [], plusAddressing: false, mode: 'ACTIVE' }).expect(204);
    expect((await list(admin))[0]).toMatchObject({ mode: 'ACTIVE' });
    await w.as(w.http.put(`/v1/mailboxes/${id}`), admin).send({ aliases: [], plusAddressing: false }).expect(204); // the mode is optional: it stays
    expect((await list(admin))[0]).toMatchObject({ mode: 'ACTIVE' });
    expect(w.problem(await w.as(w.http.put(`/v1/mailboxes/${id}`), admin).send({ aliases: [], plusAddressing: false, mode: 'SILENT' }).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('changes the aliases and the subaddress option', async () => {
    const { id } = (await register(admin, { address: 'soporte@acme.example.com', productId: w.productA }).expect(201)).body as { id: string };
    await w.as(w.http.put(`/v1/mailboxes/${id}`), admin).send({ aliases: ['ayuda@acme.example.com'], plusAddressing: true }).expect(204);
    expect((await list(admin))[0]).toMatchObject({ aliases: ['ayuda@acme.example.com'], plusAddressing: true });
    expect(w.problem(await w.as(w.http.put(`/v1/mailboxes/${id}`), admin).send({ aliases: ['x+y@acme.example.com'], plusAddressing: false }).expect(422)).code).toBe('INVALID_MAILBOX_DATA');
  });
});
