import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { gmailClientConfiguredSchema, gmailClientSchema, installationStatusSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const REDIRECT = 'https://desk.example.com/mailboxes/callback';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

const tokenOf = async (app: TestApp, agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
const anAgent = async (app: TestApp, displayName: string, tenantAdmin: boolean): Promise<string> => {
  const { agentId } = expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName }));
  if (tenantAdmin) await app.get<Connection>(MONGO_CONNECTION).collection('agents').updateOne({ displayName }, { $set: { tenantAdmin: true } });
  return agentId;
};

/** ADR-0052 §5 through the real app: the Gmail OAuth client of a self-hosted installation saved from the panel, sealed in the directory, in use at once; the environment wins. */
describe('the Gmail OAuth client from the panel: /v1/installation/gmail-client', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, secretSealing: sealing, gmail: { redirectUri: REDIRECT }, installation: { publicUrl: 'https://desk.example.com' } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await Promise.all(['agents', 'platform_admin_guard', 'support_mailboxes', 'outbox'].map((name) => app.get<Connection>(MONGO_CONNECTION).collection(name).deleteMany({})));
    await app.get<Connection>(DIRECTORY_CONNECTION).collection('mailbox_addresses').deleteMany({});
    admin = await tokenOf(app, await anAgent(app, 'Installer', true));
  });

  const client = async () => gmailClientSchema.parse((await http.get('/v1/installation/gmail-client').set(admin).expect(200)).body);
  const save = (body: object) => http.put('/v1/installation/gmail-client').set(admin).send(body);
  /** A support mailbox registered from the panel and marked connected, with a token that does not open (no revocation is attempted at Google). */
  const aConnectedMailbox = async (address: string): Promise<string> => {
    const { id } = (await http.post('/v1/mailboxes').set(admin).send({ address, productId: null }).expect(201)).body as { id: string };
    await app.get<Connection>(MONGO_CONNECTION).collection('support_mailboxes').updateOne({ address }, { $set: { status: 'CONNECTED', refreshToken: 'not-a-sealed-token', connectedAt: new Date() } });
    return id;
  };
  const statusOf = async (address: string): Promise<unknown> => (await app.get<Connection>(MONGO_CONNECTION).collection('support_mailboxes').findOne({ address }))?.['status'];

  it('saves a client, its secret sealed in the directory, and uses it at once to send a mailbox to Google', async () => {
    expect(await client()).toEqual({ source: 'NONE', clientId: null, redirectUri: REDIRECT, editable: true, connectedMailboxes: 0 });

    const res = await save({ clientId: 'saved.apps.googleusercontent.com', clientSecret: 'CANARY-GMAIL-SECRET' }).expect(200);

    expect(gmailClientConfiguredSchema.parse(res.body)).toEqual({ disconnectedMailboxes: 0 });
    expect(await client()).toMatchObject({ source: 'INSTALLATION', clientId: 'saved.apps.googleusercontent.com' });
    const stored = await app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_gmail_client').find().toArray();
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain('CANARY-GMAIL-SECRET');
    expect(JSON.stringify(res.body)).not.toContain('CANARY');

    const { id } = (await http.post('/v1/mailboxes').set(admin).send({ address: 'soporte@acme.example.com', productId: null }).expect(201)).body as { id: string };
    const { authorizationUrl } = (await http.post(`/v1/mailboxes/${id}/connection`).set(admin).expect(200)).body as { authorizationUrl: string };
    expect(new URL(authorizationUrl).searchParams.get('client_id')).toBe('saved.apps.googleusercontent.com');
    expect(new URL(authorizationUrl).searchParams.get('redirect_uri')).toBe(REDIRECT);
    expect(installationStatusSchema.parse((await http.get('/v1/installation/status').set(admin).expect(200)).body).gmailClient).toEqual({ source: 'INSTALLATION', clientId: 'saved.apps.googleusercontent.com' });
  });

  it('disconnects the connected mailboxes when the client id changes, and keeps them for a new secret of the same client', async () => {
    await save({ clientId: 'first-client', clientSecret: 's1' }).expect(200);
    await aConnectedMailbox('soporte@acme.example.com');
    expect((await client()).connectedMailboxes).toBe(1);

    expect((await save({ clientId: 'first-client', clientSecret: 's2' }).expect(200)).body).toEqual({ disconnectedMailboxes: 0 });
    expect(await statusOf('soporte@acme.example.com')).toBe('CONNECTED');

    expect((await save({ clientId: 'second-client', clientSecret: 's3' }).expect(200)).body).toEqual({ disconnectedMailboxes: 1 });
    expect(await statusOf('soporte@acme.example.com')).toBe('DISCONNECTED');
    expect(await client()).toMatchObject({ clientId: 'second-client', connectedMailboxes: 0 });
  });

  it('refuses malformed clients (422) and anybody but the organization administrator (403)', async () => {
    const malformed = await save({ clientId: 'has space', clientSecret: 's' });
    const agent = await tokenOf(app, await anAgent(app, 'Agent', false));
    const forbidden = await http.put('/v1/installation/gmail-client').set(agent).send({ clientId: 'x', clientSecret: 'y' });

    expect([malformed.status, problemDetailsSchema.parse(malformed.body).code]).toEqual([422, 'INVALID_GMAIL_CLIENT_DATA']);
    expect([forbidden.status, problemDetailsSchema.parse(forbidden.body).code]).toEqual([403, 'INSUFFICIENT_ROLE']);
    expect((await http.get('/v1/installation/gmail-client').set(agent)).status).toBe(403);
  });
});

describe('the Gmail OAuth client when the environment provides it', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, secretSealing: sealing, gmail: { oauth: { clientId: 'env-client', clientSecret: 'env-secret', redirectUri: REDIRECT }, redirectUri: REDIRECT } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('is read-only: GMAIL_OAUTH_* win (409 on a save)', async () => {
    const admin = await tokenOf(app, await anAgent(app, 'Installer', true));
    const http = request(app.app.getHttpServer());

    expect(gmailClientSchema.parse((await http.get('/v1/installation/gmail-client').set(admin).expect(200)).body)).toMatchObject({ source: 'ENVIRONMENT', clientId: 'env-client', editable: false });
    const refused = await http.put('/v1/installation/gmail-client').set(admin).send({ clientId: 'other', clientSecret: 's' });
    expect([refused.status, problemDetailsSchema.parse(refused.body).code]).toEqual([409, 'GMAIL_CLIENT_MANAGED_BY_ENVIRONMENT']);
  });
});

describe('the Gmail OAuth client in hosted mode', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('does not exist: 404 to everyone', async () => {
    const http = request(app.app.getHttpServer());
    expect((await http.get('/v1/installation/gmail-client')).status).toBe(404);
    expect((await http.put('/v1/installation/gmail-client').send({ clientId: 'x', clientSecret: 'y' })).status).toBe(404);
  });
});
