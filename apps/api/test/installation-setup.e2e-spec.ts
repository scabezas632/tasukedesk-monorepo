import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { agentSessionSchema, installationSetupSchema, oidcAuthorizationSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SetupCodeSecrets } from '../src/identity/application/ports/setup-codes.js';
import type { AgentAuthConfig, AgentIdentityProviderConfig } from '../src/identity/infrastructure/config/agent-auth.config.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import { BudgetRateLimiter } from './fakes/fake-rate-limiter.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';

const ISSUER = 'https://login.acme.example.com';
const CALLBACK = 'https://desk.example.com/auth/oidc/callback';
const SECRET = 'CANARY-CLIENT-SECRET';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const OIDC: AgentIdentityProviderConfig = {
  kind: 'OIDC', name: 'acme-sso', displayName: 'Acme', issuer: ISSUER, clientId: 'tasuke', clientSecret: SECRET, clientAuthMethod: 'client_secret_basic',
  redirectUris: [CALLBACK], allowedDomains: [], jit: { enabled: false, allowedDomains: [] },
};
const auth: AgentAuthConfig = { providers: [OIDC], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/** The codes this file's installation is given, one per boot, in order (the real generator is random). */
const CODES = ['0123456789ABCDEFGHJKMNPQRSTVWX', 'ZZZZZYYYYYXXXXXWWWWWVVVVVTTTTT'];
class ScriptedSetupCodeSecrets implements SetupCodeSecrets {
  private next = 0;
  generate(): string {
    return CODES[this.next++] ?? 'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMM';
  }
  digestOf(code: string): string {
    return createHash('sha256').update(code, 'utf8').digest('hex');
  }
}

/**
 * ADR-0052 §4 through the real app: a self-hosted installation without BOOTSTRAP_ADMIN_* offers a setup code at boot; the person who starts a sign-in of the code flow with
 * it and comes back becomes the administrator of the organization; the code is burned; a wrong code is the generic 401 and the attempts are limited; hosted mode has none.
 */
describe('claiming a self-hosted installation with the setup code (ADR-0052)', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let idp: OidcTestProvider;
  const limiter = new BudgetRateLimiter(3);

  beforeAll(async () => {
    const clock = new FakeClock(TTL_SAFE_EPOCH);
    idp = await OidcTestProvider.start(ISSUER, clock);
    idp.register({ clientId: 'tasuke', method: 'client_secret_basic', secret: SECRET });
    app = await createTestApp({ clock, agentAuth: auth, secretSealing: sealing, oidcFetch: idp.fetch, setupCode: { secrets: new ScriptedSetupCodeSecrets(), rateLimiter: limiter } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const codes = () => app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_setup_codes');
  const start = (setupCode?: string) => http.post('/v1/auth/oidc/authorizations').send({ provider: 'acme-sso', redirectUri: CALLBACK, ...(setupCode === undefined ? {} : { setupCode }) });
  const generic401 = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
  };
  /** A wrong setup code: 401 with a code of its own, so the setup screen never mistakes another refusal for it. */
  const codeRefused = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'SETUP_CODE_INVALID']);
  };

  it('offers one code at boot, kept as its digest only, and tells the panel the installation is unclaimed', async () => {
    const stored = await codes().find().toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0]?._id).toBe(createHash('sha256').update(CODES[0] ?? '').digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(CODES[0]);
    const res = await http.get('/v1/installation/setup').expect(200);
    expect([installationSetupSchema.parse(res.body), res.headers['cache-control']]).toEqual([{ status: 'UNCLAIMED' }, 'no-store']);
  });

  it('refuses a wrong code with 401 SETUP_CODE_INVALID and keeps no attempt; another refusal stays the generic 401', async () => {
    codeRefused(await start('ZZZZZ-YYYYY-XXXXX-WWWWW-VVVVV-TTTTT'));
    generic401(await http.post('/v1/auth/oidc/authorizations').send({ provider: 'nope', redirectUri: CALLBACK, setupCode: CODES[0] }));
    expect(await app.get<Connection>(DIRECTORY_CONNECTION).collection('agent_sign_in_attempts').countDocuments()).toBe(0);
  });

  it('limits the attempts with a code per address, whatever the code (429 with Retry-After)', async () => {
    limiter.reset();
    for (let attempt = 0; attempt < 2; attempt++) codeRefused(await start('wrong'));
    const valid = await start(CODES[0]);
    expect(valid.status).toBe(201);
    const braked = await start(CODES[0]);
    expect([braked.status, problemDetailsSchema.parse(braked.body).code, braked.headers['retry-after']]).toEqual([429, 'RATE_LIMITED', '60']);
    expect((await start()).status).toBe(201); // a sign-in without a code spends nothing of it
    limiter.reset();
  });

  it('makes the person who comes back the administrator, burns the code and refuses it afterwards', async () => {
    const { authorizationUrl } = oidcAuthorizationSchema.parse((await start(' 01234-56789-abcde-fghjk-mnpqr-stvwx ').expect(201)).body);
    const { code, state } = idp.authorize(authorizationUrl, { subject: 'subject-of-ada', claims: { email: 'ada@acme.example.com', email_verified: true, name: 'Ada Lovelace' } });
    const session = agentSessionSchema.parse((await http.post('/v1/auth/oidc/sessions').send({ state, code }).expect(201)).body);
    const me = (await http.get('/v1/me').set({ Authorization: `Bearer ${session.accessToken}` }).expect(200)).body as { kind: string; displayName: string; platformAdmin: boolean };
    expect(me).toMatchObject({ kind: 'AGENT', displayName: 'Ada Lovelace', platformAdmin: true });
    expect(await codes().countDocuments()).toBe(0);
    expect(installationSetupSchema.parse((await http.get('/v1/installation/setup').expect(200)).body)).toEqual({ status: 'CLAIMED' });
    codeRefused(await start(CODES[0]));
    const audit = await app.get<Connection>(MONGO_CONNECTION).collection('outbox').find({ 'actor.id': 'installation-setup' }).project({ type: 1, _id: 0 }).toArray();
    expect(audit.map((event) => String(event['type']))).toEqual(['identity.agent-registered', 'identity.identity-linked']);
  });

  it('refuses a code once it was burned', async () => {
    expect(await codes().countDocuments()).toBe(0);
    codeRefused(await start('01234-56789-ABCDE-FGHJK-MNPQR-STVWX'));
  });
});

describe('two people who started with the same setup code come back at once (ADR-0052)', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let idp: OidcTestProvider;

  beforeAll(async () => {
    const clock = new FakeClock(TTL_SAFE_EPOCH);
    idp = await OidcTestProvider.start(ISSUER, clock);
    idp.register({ clientId: 'tasuke', method: 'client_secret_basic', secret: SECRET });
    app = await createTestApp({ clock, agentAuth: auth, secretSealing: sealing, oidcFetch: idp.fetch, setupCode: { secrets: new ScriptedSetupCodeSecrets() } });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  it('makes exactly one of them the administrator: the other is refused and nothing of it is kept', async () => {
    const returns = [];
    for (const subject of ['subject-of-ada', 'subject-of-eve']) {
      const { authorizationUrl } = oidcAuthorizationSchema.parse((await http.post('/v1/auth/oidc/authorizations').send({ provider: 'acme-sso', redirectUri: CALLBACK, setupCode: CODES[0] }).expect(201)).body);
      returns.push(idp.authorize(authorizationUrl, { subject, claims: { email: `${subject}@acme.example.com`, email_verified: true, name: subject } }));
    }
    // Both attempts hold the code; both returns are sent at once and handled concurrently, in two transactions that each lock the administration
    // of the organization. Whatever the order the store serializes them in, exactly one claim may win.
    const outcomes = await Promise.all(returns.map(({ state, code }) => http.post('/v1/auth/oidc/sessions').send({ state, code })));
    expect(outcomes.map((res) => res.status).sort((a, b) => a - b)).toEqual([201, 401]);
    const refused = outcomes.find((res) => res.status === 401);
    expect(problemDetailsSchema.parse(refused?.body).code).toBe('AUTHENTICATION_FAILED');
    const admins = await app.get<Connection>(MONGO_CONNECTION).collection('agents').find({ tenantAdmin: true }).toArray();
    expect(admins).toHaveLength(1);
    expect(await app.get<Connection>(MONGO_CONNECTION).collection('agents').countDocuments()).toBe(1);
    expect(await app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_setup_codes').countDocuments()).toBe(0);
  });
});

describe('a hosted installation never offers nor accepts a setup code (ADR-0052)', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' },
      setupCode: { secrets: new ScriptedSetupCodeSecrets(), rateLimiter: new BudgetRateLimiter(100) },
    });
  });
  afterAll(async () => {
    await app.close();
  });

  it('keeps no code, answers 404 to the status and the generic 401 to a sign-in with a code', async () => {
    const http = request(app.app.getHttpServer());
    expect(await app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_setup_codes').countDocuments()).toBe(0);
    const status = await http.get('/v1/installation/setup');
    expect(status.status).toBe(404);
    const started = await http.post('/v1/auth/oidc/authorizations').send({ provider: 'acme-sso', redirectUri: CALLBACK, setupCode: CODES[0] });
    expect([started.status, problemDetailsSchema.parse(started.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
  });
});
