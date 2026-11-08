import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { MCP_AUTHORIZATION_BROWSER_HEADER, mcpAuthorizationBrowserCookieOf, mcpConsentDecisionSchema, mcpConsentSchema, mcpSignInBoundSchema, problemDetailsSchema } from '@tasuke/contracts';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { CryptoKey } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { JoseExternalTokenVerifier } from '../src/identity/infrastructure/jose-external-token.verifier.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CLAUDE_WEB_CLIENT_ID } from '../src/mcp/domain/mcp-oauth-clients.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { clearDirectory } from './support/directory.js';
import { lazyUsedTokenStore } from './support/lazy-used-token-store.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const ORIGIN = 'https://acme.desk.example.com';
const BRIDGE_ISSUER = 'https://products.acme.example.com';
const SUBJECT = 'product-user-ada';
const VERIFIER = randomBytes(32).toString('base64url');
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/**
 * ADR-0103 §2 step 2, «El puente funciona igual, con su propio callback»: the product-users bridge sends the browser back to the panel's own callback with a
 * token of the product; the panel hands it to the transaction, which admits the agent like the panel sign-in does (an ACTIVE agent that holds the identity), with
 * no panel session, and binds the identity to the browser-bound transaction.
 */
describe('MCP authorization through the product-users bridge', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let clock: FakeClock;
  let bridgeKey: CryptoKey;
  let adaId: string;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    const pair = await generateKeyPair('ES256');
    bridgeKey = pair.privateKey;
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'bridge-1', alg: 'ES256', use: 'sig' }] });
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [{ name: 'products', issuer: BRIDGE_ISSUER, jwksUri: `${BRIDGE_ISSUER}/jwks`, audience: 'tasuke-agent' }], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      externalTokenVerifier: new JoseExternalTokenVerifier(clock, lazyUsedTokenStore(() => testApp), () => jwks),
      mcpAuthorization: { publicUrl: ORIGIN },
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  const directory = (): Connection => testApp.get<Connection>(DIRECTORY_CONNECTION);
  beforeEach(async () => {
    clock.advance({ seconds: 3_600 });
    await Promise.all(['agents', 'outbox', 'integration_settings', 'mcp_authorization_codes', 'mcp_grants'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp);
    await Promise.all(['agent_sessions', 'agent_used_tokens', 'mcp_authorization_transactions'].map((name) => directory().collection(name).deleteMany({})));
    const { agentId: adminId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    const admin = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(adminId, TEST_TENANT_ID)).accessToken}` };
    adaId = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Ada' })).agentId;
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId: adaId, provider: 'products', subject: SUBJECT }));
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'claude' }] }).expect(200);
  });

  const bridgeToken = (claims: Record<string, unknown> = {}): Promise<string> => {
    const now = Math.floor(clock.now().getTime() / 1000);
    return new SignJWT({ iss: BRIDGE_ISSUER, aud: 'tasuke-agent', sub: SUBJECT, jti: randomUUID(), iat: now, exp: now + 60, ...claims }).setProtectedHeader({ alg: 'ES256', kid: 'bridge-1' }).sign(bridgeKey);
  };
  const started = async (): Promise<{ transaction: string; browser: Record<string, string> }> => {
    const res = await http
      .get('/v1/oauth/authorize')
      .query({ response_type: 'code', client_id: CLAUDE_WEB_CLIENT_ID, redirect_uri: REDIRECT, code_challenge: CHALLENGE, code_challenge_method: 'S256', resource: `${ORIGIN}/v1/mcp`, scope: 'mcp:tickets', state: 'claude-state' })
      .expect(302);
    const transaction = new URL(res.headers['location'] ?? '', ORIGIN).searchParams.get('transaction') ?? '';
    const name = mcpAuthorizationBrowserCookieOf(transaction);
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((entry) => entry.startsWith(`${name}=`)) ?? '';
    return { transaction, browser: { [MCP_AUTHORIZATION_BROWSER_HEADER]: cookie.split(';')[0]?.split('=')[1] ?? '' } };
  };
  const bridged = (transaction: string, browser: Record<string, string>, token: string) => http.post(`/v1/oauth/transactions/${transaction}/bridge-identity`).set(browser).send({ token });
  const refusedAs = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([400, 'MCP_AUTHORIZATION_FAILED']);
  };

  it('binds the bridge identity to the transaction without a panel session, and the whole flow ends with a grant authorized with the bridge', async () => {
    const { transaction, browser } = await started();
    const { csrfToken } = mcpSignInBoundSchema.parse((await bridged(transaction, browser, await bridgeToken()).expect(200)).body);
    expect(await directory().collection('agent_sessions').countDocuments({})).toBe(0);
    expect(mcpConsentSchema.parse((await http.get(`/v1/oauth/transactions/${transaction}`).set(browser).expect(200)).body)).toMatchObject({ status: 'AWAITING_CONSENT', agentName: 'Ada' });
    const { redirectTo } = mcpConsentDecisionSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200)).body);
    const code = new URL(redirectTo).searchParams.get('code') ?? '';
    const issued = await http
      .post('/v1/oauth/token')
      .type('form')
      .send({ grant_type: 'authorization_code', client_id: CLAUDE_WEB_CLIENT_ID, code, code_verifier: VERIFIER, redirect_uri: REDIRECT, resource: `${ORIGIN}/v1/mcp` })
      .expect(200);
    expect(issued.body).toMatchObject({ token_type: 'Bearer', scope: 'mcp:tickets' });
    expect(await connection().collection('mcp_grants').findOne({})).toMatchObject({ provider: 'products', subject: SUBJECT, revokedAt: null });
  });

  it('refuses another browser, a bad token, a replayed token, an inactive agent, and a transaction already signed in, with the one generic failure', async () => {
    const { transaction, browser } = await started();
    const other = await started();
    refusedAs(await bridged(transaction, {}, await bridgeToken()));
    refusedAs(await bridged(transaction, other.browser, await bridgeToken()));
    refusedAs(await bridged(transaction, browser, 'garbage'));
    refusedAs(await bridged(transaction, browser, await bridgeToken({ sub: 'nobody-linked' })));
    const token = await bridgeToken();
    await bridged(transaction, browser, token).expect(200);
    refusedAs(await bridged(other.transaction, other.browser, token)); // a bridge token signs in once
    refusedAs(await bridged(transaction, browser, await bridgeToken())); // already signed in
    expectOk(await testApp.get(DeactivateAgent).execute({ actor: root, agentId: adaId }));
    refusedAs(await bridged(other.transaction, other.browser, await bridgeToken()));
  });
});
