import { generateKeyPairSync } from 'node:crypto';
import { installationStatusSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { DiagnosisFinding, InstallationDiagnosis } from '../src/installation/application/ports/installation-diagnosis.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { BudgetRateLimiter } from './fakes/fake-rate-limiter.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const GMAIL = { clientId: 'gmail-client.apps.googleusercontent.com', clientSecret: 'CANARY-GMAIL-SECRET', redirectUri: 'https://desk.example.com/mailboxes/callback' };

const pending: DiagnosisFinding = {
  check: 'migrations', status: 'warn', code: 'MIGRATIONS_PENDING', title: 'Migraciones', text: 'Hay 2 migraciones pendientes.', cause: 'c', fix: 'f', facts: {},
};
const discovered: DiagnosisFinding = {
  check: 'sign-in', status: 'ok', code: 'PROVIDER_DISCOVERED', title: 'Ingreso de agentes', text: 'ok', facts: { redirectUris: ['https://desk.example.com/auth/oidc/callback'] },
};

class CountingDiagnosis implements InstallationDiagnosis {
  runs = 0;
  run(): Promise<readonly DiagnosisFinding[]> {
    this.runs += 1;
    return Promise.resolve([discovered, pending]);
  }
}

/** ADR-0052 §5 through the real app: the «Instalación» status of a self-hosted installation, for its TENANT_ADMIN only; hosted mode has no such route. */
describe('the installation status: GET /v1/installation/status', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  const diagnosis = new CountingDiagnosis();
  const limiter = new BudgetRateLimiter(3, 42);

  beforeAll(async () => {
    app = await createTestApp({ clock: new FakeClock(TTL_SAFE_EPOCH), agentAuth, gmail: { oauth: GMAIL }, installation: { diagnosis, publicUrl: 'https://desk.example.com', rateLimiter: limiter } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const tokenOf = async (agentId: string): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string, tenantAdmin: boolean): Promise<string> => {
    const { agentId } = expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName }));
    if (tenantAdmin) await app.get<Connection>(MONGO_CONNECTION).collection('agents').updateOne({ displayName }, { $set: { tenantAdmin: true } });
    return agentId;
  };

  it('answers the diagnosis, the addresses to copy and the Gmail client by its id, never its secret', async () => {
    limiter.reset();
    const admin = await tokenOf(await anAgent('Installer', true));

    const res = await http.get('/v1/installation/status').set(admin).expect(200);

    const body = installationStatusSchema.parse(res.body);
    expect(body).toMatchObject({
      summary: 'warn',
      findings: [discovered, pending],
      publicUrl: 'https://desk.example.com',
      redirectUris: { signIn: 'https://desk.example.com/auth/oidc/callback', mailboxes: 'https://desk.example.com/mailboxes/callback' },
      gmailClient: { source: 'ENVIRONMENT', clientId: GMAIL.clientId },
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toContain('CANARY');
  });

  it('runs the diagnosis once for the reloads of the cache window, and limits each administrator (429 with Retry-After)', async () => {
    limiter.reset();
    const admin = await tokenOf(await anAgent('Reloader', true));
    const before = diagnosis.runs;

    for (let read = 0; read < 3; read++) await http.get('/v1/installation/status').set(admin).expect(200);
    const refused = await http.get('/v1/installation/status').set(admin);

    expect(diagnosis.runs - before).toBeLessThanOrEqual(1);
    expect([refused.status, problemDetailsSchema.parse(refused.body).code, refused.headers['retry-after']]).toEqual([429, 'RATE_LIMITED', '42']);
  });

  it('refuses whoever is not the organization administrator: a PRODUCT_ADMIN is 403, nobody is 401', async () => {
    limiter.reset();
    const { productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' }));
    const productAdmin = await anAgent('Product admin', false);
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: productAdmin, productId, role: 'PRODUCT_ADMIN' }));

    const forbidden = await http.get('/v1/installation/status').set(await tokenOf(productAdmin));
    const anonymous = await http.get('/v1/installation/status');

    expect([forbidden.status, problemDetailsSchema.parse(forbidden.body).code]).toEqual([403, 'INSUFFICIENT_ROLE']);
    expect(anonymous.status).toBe(401);
  });
});

describe('the installation status in hosted mode', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('does not exist: 404 to everyone, before any authentication', async () => {
    const res = await request(app.app.getHttpServer()).get('/v1/installation/status');

    expect([res.status, problemDetailsSchema.parse(res.body).status]).toEqual([404, 404]);
  });
});
