import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the BFF for personal access tokens (ADR-0131 §8) as a browser meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of a request,
 * ask the API through the SDK as the agent and forward the answer or the Problem Details as they are; who may do what is the API's to decide (golden rule 9).
 */
const api = await startFakeApi();
afterAll(() => api.close());

await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  }),
});

const AGENT = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
const TOKEN = '3b9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const page = { items: [{ id: TOKEN, name: 'ci', prefix: 'abcd', createdAt: '2026-12-01T10:00:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: null }], nextCursor: null };

describe('the personal access tokens of the agent', () => {
  it('reads the own list, with the switch, as the agent', async () => {
    api.stub('GET', '/v1/me/personal-access-tokens?limit=50', { status: 200, body: { enabled: true, ...page } });
    const response = await send(jar, '/api/me/personal-access-tokens?limit=50');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ enabled: true, ...page });
    expect(callTo('GET', '/v1/me/personal-access-tokens?limit=50')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('creates a token: the API gets the name and the lifetime, the plaintext comes back once and is never cacheable', async () => {
    const created = { id: TOKEN, token: 'tsp_abcd_s3cret', prefix: 'abcd', expiresAt: null };
    api.stub('POST', '/v1/me/personal-access-tokens', { status: 201, body: created });
    const response = await mutate(jar, 'POST', '/api/me/personal-access-tokens', { name: 'ci', expiresInDays: 90 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(created);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(callTo('POST', '/v1/me/personal-access-tokens')?.body).toEqual({ name: 'ci', expiresInDays: 90 });
  });

  it('creates a token with no expiry when the lifetime is null', async () => {
    api.stub('POST', '/v1/me/personal-access-tokens', { status: 201, body: { id: TOKEN, token: 'tsp_abcd_s3cret', prefix: 'abcd', expiresAt: null } });
    await mutate(jar, 'POST', '/api/me/personal-access-tokens', { name: 'ci', expiresInDays: null });
    expect(callTo('POST', '/v1/me/personal-access-tokens')?.body).toEqual({ name: 'ci', expiresInDays: null });
  });

  it.each([
    ['the organization has them off', 409, 'PERSONAL_ACCESS_TOKENS_DISABLED'],
    ['the agent holds ten active ones', 409, 'PERSONAL_ACCESS_TOKEN_LIMIT_REACHED'],
    ['a personal access token is the caller', 403, 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED'],
  ])('forwards the refusal when %s', async (_label, status, code) => {
    api.stub('POST', '/v1/me/personal-access-tokens', { status, code });
    const response = await mutate(jar, 'POST', '/api/me/personal-access-tokens', { name: 'ci', expiresInDays: 90 });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });

  it.each([
    ['no name', { name: '', expiresInDays: 90 }],
    ['a name over 100 characters', { name: 'x'.repeat(101), expiresInDays: 90 }],
    ['a lifetime that is not offered', { name: 'ci', expiresInDays: 7 }],
    ['a field it does not know', { name: 'ci', expiresInDays: 90, agentId: AGENT }],
  ])('refuses %s without asking the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', '/api/me/personal-access-tokens', body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('revokes an own token', async () => {
    api.stub('POST', `/v1/me/personal-access-tokens/${TOKEN}/revocation`, { status: 204 });
    const response = await mutate(jar, 'POST', `/api/me/personal-access-tokens/${TOKEN}/revocation`, undefined);
    expect(response.status).toBe(204);
    expect(callTo('POST', `/v1/me/personal-access-tokens/${TOKEN}/revocation`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a token that is not an id, without asking the API', async () => {
    const response = await mutate(jar, 'POST', '/api/me/personal-access-tokens/not-an-id/revocation', undefined);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the personal access tokens of the organization', () => {
  it('reads the tokens of every agent, or of one, and forwards the page as it is', async () => {
    const admin = { items: [{ ...page.items[0], agentId: AGENT }], nextCursor: 'c2' };
    api.stub('GET', `/v1/personal-access-tokens?agentId=${AGENT}&limit=30&cursor=c1`, { status: 200, body: admin });
    const response = await send(jar, `/api/personal-access-tokens?agentId=${AGENT}&limit=30&cursor=c1`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(admin);
    api.stub('GET', '/v1/personal-access-tokens', { status: 200, body: admin });
    expect((await send(jar, '/api/personal-access-tokens')).status).toBe(200);
  });

  it.each(['/api/personal-access-tokens?agentId=nope', '/api/personal-access-tokens?surprise=1', '/api/personal-access-tokens?limit=101'])('refuses %s before it reaches the API', async (path) => {
    const response = await send(jar, path);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal to who is not the organization administrator', async () => {
    api.stub('GET', '/v1/personal-access-tokens', { status: 403, code: 'INSUFFICIENT_ROLE' });
    const response = await send(jar, '/api/personal-access-tokens');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
  });

  it('revokes the token of any agent', async () => {
    api.stub('POST', `/v1/personal-access-tokens/${TOKEN}/revocation`, { status: 204 });
    const response = await mutate(jar, 'POST', `/api/personal-access-tokens/${TOKEN}/revocation`, undefined);
    expect(response.status).toBe(204);
  });

  it('reads and changes the organization switch', async () => {
    api.stub('GET', '/v1/personal-access-tokens-setting', { status: 200, body: { enabled: false, updatedAt: null } });
    const read = await send(jar, '/api/personal-access-tokens-setting');
    expect(await read.json()).toEqual({ enabled: false, updatedAt: null });
    api.stub('PUT', '/v1/personal-access-tokens-setting', { status: 200, body: { enabled: true, updatedAt: '2026-12-02T10:00:00.000Z' } });
    const changed = await mutate(jar, 'PUT', '/api/personal-access-tokens-setting', { enabled: true });
    expect(changed.status).toBe(200);
    expect(callTo('PUT', '/v1/personal-access-tokens-setting')?.body).toEqual({ enabled: true });
  });

  it('refuses a switch that is not a boolean, or has more fields, without asking the API', async () => {
    expect((await mutate(jar, 'PUT', '/api/personal-access-tokens-setting', { enabled: 'yes' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', '/api/personal-access-tokens-setting', { enabled: true, extra: 1 })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
