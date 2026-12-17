import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mcpClientsSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const BOT = 'xoxb-mcp-bot';
const APP = 'xapp-mcp-app';
const slackbot = (enabled: boolean, available: boolean, reason = 'SLACK_NOT_CONNECTED') => ({ client: 'slackbot', enabled, available, unavailableReason: available ? null : reason });
/** ADR-0103 §6: Claude needs nothing of the installation, so it is always available. */
const CLAUDE_OFF = { client: 'claude', enabled: false, available: true, unavailableReason: null } as const;
/** ADR-0132 §1: ChatGPT, Cursor and Gemini need nothing of the installation either (ADR-0037): always available, off until the administrator enables them. */
const OTHER_OAUTH_OFF = [
  { client: 'chatgpt', enabled: false, available: true, unavailableReason: null },
  { client: 'cursor', enabled: false, available: true, unavailableReason: null, preRegisteredClientId: 'tasuke-cursor' },
  { client: 'gemini', enabled: false, available: true, unavailableReason: null, preRegisteredClientId: 'tasuke-gemini-cli' },
  { client: 'mcp-remote', enabled: false, available: true, unavailableReason: null, preRegisteredClientId: 'tasuke-mcp-remote' },
] as const;
/** ADR-0132 §3: only the clients configured by hand carry a public client id in the catalog; ChatGPT (CIMD) and the others carry none. */
const PRE_REGISTERED = { chatgpt: undefined, cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli', 'mcp-remote': 'tasuke-mcp-remote' } as const;
const standingOf = (client: keyof typeof PRE_REGISTERED, enabled: boolean) => ({ client, enabled, available: true, unavailableReason: null, ...(PRE_REGISTERED[client] === undefined ? {} : { preRegisteredClientId: PRE_REGISTERED[client] }) });
/** ADR-0104 §7: the four content permissions of an enabled client, off unless given. */
const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false } as const;
const SIGNING_SECRET = '0123456789abcdef0123456789abcdef';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** ADR-0103 §6 through the real app: the organization's MCP clients, none by default, changed by its administrator only, in its own subdocument. */
describe('the MCP clients of the organization: /v1/mcp-clients', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: APP, team: { id: 'T0042', name: 'Acme' }, botUserId: 'U0TASUKE' });
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;
  let productAdmin: Headers;
  let member: Headers;

  beforeAll(async () => {
    await slack.start();
    app = await createTestApp({ agentAuth, secretSealing: sealing, slack: { apiUrl: slack.apiUrl } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await slack.stop();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName })).agentId;

  beforeEach(async () => {
    await Promise.all(['agents', 'products', 'teams', 'integration_settings', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    const adminId = await anAgent('Installer');
    await connection().collection('agents').updateOne({ displayName: 'Installer' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
    const { productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' }));
    const productAdminId = await anAgent('Product admin');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: productAdminId, productId, role: 'PRODUCT_ADMIN' }));
    productAdmin = await tokenOf(productAdminId);
    const memberId = await anAgent('Member');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: memberId, productId, role: 'AGENT' }));
    member = await tokenOf(memberId);
    slack.reset();
    await http.delete('/v1/installation/slack').set(admin).expect(204);
  });

  /** ADR-0054 §3: the Slack app of the installation, connected from its «Instalación» page. */
  /** ADR-0054 §3 and ADR-0077 §5: the Slack app of the installation, connected from its «Instalación» page with its signing secret (or without it). */
  const connectSlack = async (options: { readonly signingSecret: boolean } = { signingSecret: true }): Promise<void> => {
    await http.put('/v1/installation/slack').set(admin).send({ botToken: BOT, appToken: APP }).expect(200);
    if (options.signingSecret) await http.put('/v1/installation/slack/signing-secret').set(admin).send({ signingSecret: SIGNING_SECRET }).expect(204);
  };

  it('enables no client while the organization never set it, and is never cached', async () => {
    const res = await http.get('/v1/mcp-clients').set(admin).expect(200);

    expect(mcpClientsSchema.parse(res.body)).toEqual({ clients: [], updatedAt: null, catalog: [slackbot(false, false), CLAUDE_OFF, ...OTHER_OAUTH_OFF] });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('is changed by the organization administrator in a subdocument of its own, and the change goes to the outbox with the list only', async () => {
    await connectSlack();
    await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: true }).expect(200);
    const before = await connection().collection('integration_settings').findOne({});

    const res = await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);

    expect(mcpClientsSchema.parse(res.body).clients).toEqual([{ client: 'slackbot', ...OFF }]);
    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(productAdmin).expect(200)).body).clients).toEqual([{ client: 'slackbot', ...OFF }]);
    const after = await connection().collection('integration_settings').findOne({});
    expect(after?.['contentInIntegrations']).toBe(true);
    expect(after?.['updatedAt']).toEqual(before?.['updatedAt']);
    expect(after?.['updatedBy']).toEqual(before?.['updatedBy']);
    expect(after?.['mcpClients']).toMatchObject({ value: [{ client: 'slackbot', ...OFF }] });
    const events = await connection().collection('outbox').find({ type: 'installation.mcp-clients-configured' }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ clients: [{ client: 'slackbot', ...OFF }] });

    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.mcp-clients-configured' })).toBe(1);
  });

  it.each(['chatgpt', 'cursor', 'gemini', 'mcp-remote'] as const)('ADR-0132 §1, ADR-0133 §1: %s is off by default, and the administrator enables it without Slack, with its four content permissions off, audited in the outbox; a product administrator cannot', async (client) => {
    const before = mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body);
    expect(before.catalog.find((standing) => standing.client === client)).toEqual(standingOf(client, false));

    await http.put('/v1/mcp-clients').set(productAdmin).send({ clients: [{ client }] }).expect(403);
    const res = await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client }] }).expect(200);

    const view = mcpClientsSchema.parse(res.body);
    expect(view.clients).toEqual([{ client, ...OFF }]);
    expect(view.catalog.find((standing) => standing.client === client)).toEqual(standingOf(client, true));
    expect(view.catalog.find((standing) => standing.client === 'slackbot')).toEqual(slackbot(false, false));
    const events = await connection().collection('outbox').find({ type: 'installation.mcp-clients-configured' }).toArray();
    expect(events.map((event) => event['payload'] as unknown)).toEqual([{ clients: [{ client, ...OFF }] }]);
  });

  it('keeps the attachments permission of an OAuth client (ADR-0157 §1), audits it with the list, and refuses it for Slackbot with 422 ACTION_NOT_OFFERED', async () => {
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'claude', attachments: true }] }).expect(200);
    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body).clients).toEqual([{ client: 'claude', ...OFF, attachments: true }]);
    const events = await connection().collection('outbox').find({ type: 'installation.mcp-clients-configured' }).toArray();
    expect(events.map((event) => event['payload'] as unknown)).toEqual([{ clients: [{ client: 'claude', ...OFF, attachments: true }] }]);

    const refused = await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot', attachments: true }] }).expect(422);
    expect(JSON.stringify(refused.body)).toContain('ACTION_NOT_OFFERED');
  });

  it('keeps the content permissions of each client (ADR-0104 §7), audits them with the list, and reads an entry stored before them as every kind off', async () => {
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'claude', internalNotes: true, ticketData: true }] }).expect(200);

    const read = mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body);
    expect(read.clients).toEqual([{ client: 'claude', ...OFF, internalNotes: true, ticketData: true }]);
    const events = await connection().collection('outbox').find({ type: 'installation.mcp-clients-configured' }).toArray();
    expect(events.map((event) => event['payload'] as unknown)).toEqual([{ clients: [{ client: 'claude', ...OFF, internalNotes: true, ticketData: true }] }]);

    await connection().collection('integration_settings').updateOne({}, { $set: { 'mcpClients.value': [{ client: 'claude' }] } }); // as stored before ADR-0104
    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body).clients).toEqual([{ client: 'claude', ...OFF }]);
  });

  it('leaves the list as it was when the message content changes', async () => {
    await connectSlack();
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);
    const before = (await connection().collection('integration_settings').findOne({}))?.['mcpClients'] as unknown;

    await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: true }).expect(200);

    expect((await connection().collection('integration_settings').findOne({}))?.['mcpClients']).toEqual(before);
    expect((await http.get('/v1/installation/integration-content').set(admin).expect(200)).body).toMatchObject({ contentInIntegrations: true });
  });

  it('reads the message content as off in a document that holds only the list', async () => {
    await connectSlack();
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [] }).expect(200);
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);

    expect((await http.get('/v1/installation/integration-content').set(admin).expect(200)).body).toEqual({ contentInIntegrations: false, updatedAt: null });
  });

  it('refuses to enable Slackbot while the installation has no Slack app connected (409), and keeps nothing', async () => {
    const res = await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(409);

    expect(problemDetailsSchema.parse(res.body).code).toBe('SLACK_NOT_CONNECTED');
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.mcp-clients-configured' })).toBe(0);
  });

  it('refuses to enable Slackbot while the Slack app has no signing secret (409), says why in the catalog, and enables it once the secret is saved', async () => {
    await connectSlack({ signingSecret: false });
    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body).catalog).toEqual([slackbot(false, false, 'SLACK_SIGNING_SECRET_MISSING'), CLAUDE_OFF, ...OTHER_OAUTH_OFF]);

    const res = await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(409);

    expect(problemDetailsSchema.parse(res.body).code).toBe('SLACK_SIGNING_SECRET_MISSING');
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.mcp-clients-configured' })).toBe(0);

    await http.put('/v1/installation/slack/signing-secret').set(admin).send({ signingSecret: SIGNING_SECRET }).expect(204);
    expect(mcpClientsSchema.parse((await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200)).body).catalog).toEqual([slackbot(true, true), CLAUDE_OFF, ...OTHER_OAUTH_OFF]);
  });

  it('says where Slackbot stands as Slack is connected and disconnected, and always lets it be disabled', async () => {
    await connectSlack();
    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body).catalog).toEqual([slackbot(false, true), CLAUDE_OFF, ...OTHER_OAUTH_OFF]);
    expect(mcpClientsSchema.parse((await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200)).body).catalog).toEqual([slackbot(true, true), CLAUDE_OFF, ...OTHER_OAUTH_OFF]);

    await http.delete('/v1/installation/slack').set(admin).expect(204);

    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(productAdmin).expect(200)).body)).toMatchObject({ clients: [{ client: 'slackbot' }], catalog: [slackbot(true, false), CLAUDE_OFF, ...OTHER_OAUTH_OFF] });
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);
    const disabled = await http.put('/v1/mcp-clients').set(admin).send({ clients: [] }).expect(200);
    expect(mcpClientsSchema.parse(disabled.body)).toMatchObject({ clients: [], catalog: [slackbot(false, false), CLAUDE_OFF, ...OTHER_OAUTH_OFF] });
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.mcp-clients-configured' })).toBe(2);
  });

  it('is read by a product administrator, who cannot change it', async () => {
    const res = await http.put('/v1/mcp-clients').set(productAdmin).send({ clients: [{ client: 'slackbot' }] }).expect(403);

    expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
  });

  it('is neither read nor changed by an agent without administration, nor by nobody', async () => {
    await http.get('/v1/mcp-clients').set(member).expect(403);
    await http.put('/v1/mcp-clients').set(member).send({ clients: [{ client: 'slackbot' }] }).expect(403);
    await http.get('/v1/mcp-clients').expect(401);
  });

  it.each([
    ['an unknown client', { clients: [{ client: 'bard' }] }],
    ['a client as a bare name', { clients: ['slackbot'] }],
    ['the same client twice', { clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }],
    ['anything else', { clients: [], enabled: true }],
    ['a content permission that is not a flag', { clients: [{ client: 'claude', conversation: 'yes' }] }],
    ['a kind of content that does not exist', { clients: [{ client: 'claude', ticketNotes: true }] }],
  ])('refuses %s', async (_, body) => {
    const res = await http.put('/v1/mcp-clients').set(admin).send(body).expect(422);

    expect(problemDetailsSchema.parse(res.body).code).toBe('VALIDATION_FAILED');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
  });
});

/** ADR-0103 §6, §9: Claude works without Slack and in the hosted version, so the setting is the organization's in both install modes, unlike «Instalación». */
describe('the MCP clients in the hosted version', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('exists: it asks for an agent (401) where the installation pages answer 404', async () => {
    const http = request(app.app.getHttpServer());

    expect(problemDetailsSchema.parse((await http.get('/v1/mcp-clients').expect(401)).body).status).toBe(401);
    await http.get('/v1/installation/integration-content').expect(404);
  });

  it('never has Slack connected, so Slackbot is not available and cannot be enabled (ADR-0054 §7)', async () => {
    const http = request(app.app.getHttpServer());
    const tenantId = TenantId('00000000-0000-7000-a000-0000000000e1');
    expectOk(await app.get<TenantRepository>(TENANT_REPOSITORY).save(expectOk(Tenant.create({ id: tenantId, slug: 'acme-mcp', name: 'Acme' }, app.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)))));
    const actor: ActorRef = { ...root, tenantId };
    const { agentId } = await app.get<TenantContext>(TENANT_CONTEXT).run(tenantId, async () => expectOk(await app.get(RegisterAgent).execute({ actor, displayName: 'Hosted admin' })));
    await app.get<Connection>(MONGO_CONNECTION).collection('agents').updateOne({ displayName: 'Hosted admin' }, { $set: { tenantAdmin: true } });
    const admin = { Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, tenantId)).accessToken}` };

    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(admin).expect(200)).body).catalog).toEqual([slackbot(false, false), CLAUDE_OFF, ...OTHER_OAUTH_OFF]);
    expect(problemDetailsSchema.parse((await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(409)).body).code).toBe('SLACK_NOT_CONNECTED');
  });
});
