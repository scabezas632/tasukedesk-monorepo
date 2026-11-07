import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { problemDetailsSchema, slackAppConnectedSchema, slackAppSchema } from '@tasuke/contracts';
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
import { FakeSlackServer } from './support/fake-slack-server.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const BOT = 'xoxb-CANARY-BOT-TOKEN';
const APP = 'xapp-CANARY-APP-TOKEN';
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

/** ADR-0054 §2-3 through the real app, against a fake of Slack's Web API: the tokens pasted in the «Instalación» page, validated, sealed, never shown again. */
describe('the Slack app from the panel: /v1/installation/slack', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: APP, team: { id: 'T0042', name: 'Acme' }, botUserId: 'U0TASUKE' });
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;

  beforeAll(async () => {
    await slack.start();
    app = await createTestApp({ agentAuth, secretSealing: sealing, slack: { apiUrl: slack.apiUrl } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await slack.stop();
  });
  beforeEach(async () => {
    slack.reset();
    await Promise.all(['agents', 'platform_admin_guard'].map((name) => app.get<Connection>(MONGO_CONNECTION).collection(name).deleteMany({})));
    await http.delete('/v1/installation/slack').set(await tokenOf(app, await anAgent(app, 'Cleaner', true)));
    admin = await tokenOf(app, await anAgent(app, 'Installer', true));
  });

  const read = async () => slackAppSchema.parse((await http.get('/v1/installation/slack').set(admin).expect(200)).body);
  const save = (body: object) => http.put('/v1/installation/slack').set(admin).send(body);

  it('offers the manifest before anything is connected', async () => {
    const view = await read();

    expect(view).toMatchObject({ connected: false, workspace: null, connectedAt: null, sealingAvailable: true, signingSecretSaved: false });
    expect(view.manifest).toContain('socket_mode_enabled: true');
  });

  it('validates the tokens with Slack, seals them in the directory and answers the workspace, never a token', async () => {
    const res = await save({ botToken: BOT, appToken: APP }).expect(200);

    expect(slackAppConnectedSchema.parse(res.body)).toEqual({ workspace: { teamId: 'T0042', teamName: 'Acme', botUserId: 'U0TASUKE' } });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(slack.calls.map((call) => call.method)).toEqual(['auth.test', 'apps.connections.open']);
    const view = await read();
    expect(view).toMatchObject({ connected: true, workspace: { teamId: 'T0042' }, signingSecretSaved: false });

    await http.put('/v1/installation/slack/signing-secret').set(admin).send({ signingSecret: 'ab'.repeat(16) }).expect(204);
    const withSecret = await http.get('/v1/installation/slack').set(admin).expect(200);
    expect(slackAppSchema.parse(withSecret.body).signingSecretSaved).toBe(true);
    expect(JSON.stringify(withSecret.body)).not.toContain('ab'.repeat(16));
    const stored = await app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_slack_app').find().toArray();
    expect(stored).toHaveLength(1);
    expect(JSON.stringify([stored, res.body, view])).not.toContain('CANARY');
  });

  it('refuses tokens Slack rejects (422) and stores nothing', async () => {
    const rejected = await save({ botToken: BOT, appToken: 'xapp-revoked' });

    expect([rejected.status, problemDetailsSchema.parse(rejected.body).code]).toEqual([422, 'SLACK_TOKENS_REJECTED']);
    expect(JSON.stringify(rejected.body)).not.toContain('xapp-revoked');
    expect((await read()).connected).toBe(false);
  });

  it('answers 503 when Slack cannot answer, and 422 for a token of the wrong kind before asking it', async () => {
    slack.fail('auth.test', 'internal_error');
    const unavailable = await save({ botToken: BOT, appToken: APP });
    const swapped = await save({ botToken: APP, appToken: BOT });

    expect([unavailable.status, problemDetailsSchema.parse(unavailable.body).code]).toEqual([503, 'SLACK_UNAVAILABLE']);
    expect([swapped.status, problemDetailsSchema.parse(swapped.body).code]).toEqual([422, 'INVALID_SLACK_TOKENS']);
    expect(slack.calls).toHaveLength(1);
  });

  it('removes the tokens (204), and Slack is off again', async () => {
    await save({ botToken: BOT, appToken: APP }).expect(200);

    await http.delete('/v1/installation/slack').set(admin).expect(204);

    expect((await read()).connected).toBe(false);
    expect(await app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_slack_app').countDocuments()).toBe(0);
  });

  it('is the organization administrator\'s only (403)', async () => {
    const agent = await tokenOf(app, await anAgent(app, 'Agent', false));

    const forbidden = await http.put('/v1/installation/slack').set(agent).send({ botToken: BOT, appToken: APP });
    expect([forbidden.status, problemDetailsSchema.parse(forbidden.body).code]).toEqual([403, 'INSUFFICIENT_ROLE']);
    expect((await http.get('/v1/installation/slack').set(agent)).status).toBe(403);
    expect((await http.delete('/v1/installation/slack').set(agent)).status).toBe(403);
    expect(slack.calls).toEqual([]);
  });
});

describe('the Slack app without a master key', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, slack: { apiUrl: 'http://127.0.0.1:9/api/' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('cannot keep tokens: 409 before Slack is asked', async () => {
    const admin = await tokenOf(app, await anAgent(app, 'Installer', true));
    const http = request(app.app.getHttpServer());

    expect(slackAppSchema.parse((await http.get('/v1/installation/slack').set(admin).expect(200)).body).sealingAvailable).toBe(false);
    const refused = await http.put('/v1/installation/slack').set(admin).send({ botToken: BOT, appToken: APP });
    expect([refused.status, problemDetailsSchema.parse(refused.body).code]).toEqual([409, 'SECRET_SEALING_NOT_CONFIGURED']);
  });
});

describe('the Slack app in hosted mode', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, secretSealing: sealing, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('does not exist (404 before authentication)', async () => {
    expect((await request(app.app.getHttpServer()).get('/v1/installation/slack')).status).toBe(404);
  });
});
