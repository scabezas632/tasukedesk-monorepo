import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The profile's routes of the BFF (ADR-0102 §8) as a browser meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of a request, ask
 * the API through the SDK as the agent and forward the answer or the Problem Details as they are; who may change what is the API's to decide (golden rule 9).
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
const NOTICE = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const AVATAR = { version: 3, url64: `/v1/agents/${AGENT}/avatar?size=64&v=3`, url256: `/v1/agents/${AGENT}/avatar?size=256&v=3` };
/** A few bytes that are not valid UTF-8, so a body decoded as text would not come back intact. */
const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 0xff, 0xfe, 0x00, 0x80, 0x57, 0x45, 0x42, 0x50]);

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

/** A multipart upload as the cropper sends it: one part named `file`. */
function upload(jarOf: Jar, parts: ReadonlyArray<{ readonly name: string; readonly filename?: string; readonly bytes: Uint8Array }>): Promise<Response> {
  const form = new FormData();
  for (const part of parts) {
    if (part.filename === undefined) form.append(part.name, new TextDecoder().decode(part.bytes));
    else form.append(part.name, new Blob([new Uint8Array(part.bytes)], { type: 'image/webp' }), part.filename);
  }
  return send(jarOf, '/api/me/avatar', { method: 'PUT', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1' }, body: form });
}

describe('the profile of the agent', () => {
  it('reads the profile from the API as the agent, and returns it as it is', async () => {
    const profile = { id: AGENT, displayName: 'Ada Agent', displayNameProvider: 'Google Workspace', email: 'ada@example.com', avatar: null, identities: [], preferences: {} };
    api.stub('GET', '/v1/me/profile', { status: 200, body: profile });
    const response = await send(jar, '/api/me/profile');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(profile);
    expect(callTo('GET', '/v1/me/profile')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes a partial change of the preferences on, and forwards a refusal with its field and reason', async () => {
    api.stub('PATCH', '/v1/me/preferences', { status: 200, body: { theme: 'dark' } });
    const response = await mutate(jar, 'PATCH', '/api/me/preferences', { theme: 'dark', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } });
    expect(response.status).toBe(200);
    expect(callTo('PATCH', '/v1/me/preferences')?.body).toEqual({ theme: 'dark', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } });

    api.stub('PATCH', '/v1/me/preferences', { status: 422, code: 'INVALID_AGENT_PREFERENCES', field: 'notifications', reason: 'UNSILENCEABLE_NOTIFICATION' });
    const refused = await mutate(jar, 'PATCH', '/api/me/preferences', { notifications: { SLA_BREACHED: { PANEL: false } } });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'INVALID_AGENT_PREFERENCES', field: 'notifications', reason: 'UNSILENCEABLE_NOTIFICATION' } });
  });

  it('refuses a preference it does not know without asking the API', async () => {
    expect((await mutate(jar, 'PATCH', '/api/me/preferences', { password: 'x' })).status).toBe(422);
    expect((await mutate(jar, 'PATCH', '/api/me/preferences', [])).status).toBe(422);
    expect((await mutate(jar, 'PATCH', '/api/me/preferences', { theme: 'neon' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the avatar', () => {
  it('passes one cropped file on as the multipart part `file`, and answers the new avatar', async () => {
    api.stub('PUT', '/v1/me/avatar', { status: 200, body: AVATAR });
    const response = await upload(jar, [{ name: 'file', filename: 'avatar.webp', bytes: WEBP }]);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(AVATAR);
    const call = callTo('PUT', '/v1/me/avatar');
    expect(call?.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(String(call?.body)).toContain('name="file"');
  });

  it('refuses a body with no file or with more than one part, and one far over the limit, without asking the API', async () => {
    expect((await upload(jar, [{ name: 'other', filename: 'a.webp', bytes: WEBP }])).status).toBe(422);
    expect((await upload(jar, [{ name: 'file', filename: 'a.webp', bytes: WEBP }, { name: 'extra', bytes: new Uint8Array([1]) }])).status).toBe(422);
    const huge = await upload(jar, [{ name: 'file', filename: 'a.webp', bytes: new Uint8Array(2 * 1024 * 1024) }]);
    expect(huge.status).toBe(413);
    expect(await huge.json()).toMatchObject({ data: { code: 'AVATAR_TOO_LARGE' } });
    expect(api.calls.filter((call) => call.path.startsWith('/v1/me/avatar'))).toHaveLength(0);
  });

  it('refuses an upload that does not say its length (a chunked body) before reading it, without asking the API', async () => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(WEBP)], { type: 'image/webp' }), 'avatar.webp');
    const encoded = new Response(form);
    const response = await send(jar, '/api/me/avatar', {
      method: 'PUT',
      headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': encoded.headers.get('content-type') ?? '' },
      body: encoded.body,
      duplex: 'half',
    } as RequestInit);
    expect(response.status).toBe(411);
    expect(await response.json()).toMatchObject({ data: { code: 'LENGTH_REQUIRED' } });
    expect(api.calls.filter((call) => call.path.startsWith('/v1/me/avatar'))).toHaveLength(0);
  });

  it('forwards the API refusal of an image with its code', async () => {
    api.stub('PUT', '/v1/me/avatar', { status: 415, code: 'UNSUPPORTED_AVATAR_TYPE' });
    const response = await upload(jar, [{ name: 'file', filename: 'a.webp', bytes: WEBP }]);
    expect(response.status).toBe(415);
    expect(await response.json()).toMatchObject({ data: { code: 'UNSUPPORTED_AVATAR_TYPE' } });
  });

  it.each([
    ['takes the provider photo', 'POST', '/api/me/avatar/from-provider', '/v1/me/avatar/from-provider', { status: 200, body: AVATAR }, 200],
    ['removes the avatar', 'DELETE', '/api/me/avatar', '/v1/me/avatar', { status: 204 }, 204],
  ] as const)('%s through the API', async (_label, method, path, apiPath, answer, status) => {
    api.stub(method, apiPath, answer);
    const response = await mutate(jar, method, path, method === 'POST' ? {} : undefined);
    expect(response.status).toBe(status);
    expect(callTo(method, apiPath)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('says a provider photo that cannot be had with its code', async () => {
    api.stub('POST', '/v1/me/avatar/from-provider', { status: 422, code: 'PROVIDER_PICTURE_UNAVAILABLE' });
    const response = await mutate(jar, 'POST', '/api/me/avatar/from-provider', {});
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'PROVIDER_PICTURE_UNAVAILABLE' } });
  });

  it('streams an agent’s image through with its bytes intact, as WebP that is never sniffed and is cached privately', async () => {
    api.stub('GET', `/v1/agents/${AGENT}/avatar?size=64&v=3`, { status: 200, body: WEBP, contentType: 'image/webp' });
    const response = await send(jar, `/api/agents/${AGENT}/avatar?size=64&v=3`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toMatch(/^private, max-age=\d+, immutable$/);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(WEBP);
  });

  it('refuses a size or a version it does not know without asking the API, and forwards a 404', async () => {
    expect((await send(jar, `/api/agents/${AGENT}/avatar?size=128&v=3`)).status).toBe(422);
    expect((await send(jar, `/api/agents/${AGENT}/avatar?size=64`)).status).toBe(422);
    expect((await send(jar, '/api/agents/not-an-id/avatar?size=64&v=3')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
    const missing = await send(jar, `/api/agents/${AGENT}/avatar?size=256&v=9`);
    expect(missing.status).toBe(404);
  });
});

describe('the linked identities', () => {
  it('starts a link with the panel’s callback, seals the attempt and answers where to send the browser', async () => {
    const authorizationUrl = 'http://127.0.0.1:4010/oidc/authorize?response_type=code&state=link-state-1';
    api.stub('POST', '/v1/me/identities/link', { status: 201, body: { authorizationUrl, expiresAt: '2026-11-07T10:10:00.000Z' } });
    const response = await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ authorizationUrl });
    expect(callTo('POST', '/v1/me/identities/link')?.body).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback` });
  });

  it('finishes a link on the callback with the agent’s session, never opening a new one, and lands on the profile', async () => {
    api.stub('POST', '/v1/me/identities/link', { status: 201, body: { authorizationUrl: 'http://127.0.0.1:4010/oidc/authorize?state=link-state-1', expiresAt: '2026-11-07T10:10:00.000Z' } });
    await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc' });
    api.stub('POST', '/v1/me/identities/link/callback', { status: 204 });
    const back = await send(jar, '/auth/oidc/callback?state=link-state-1&code=abc');
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toBe('/profile?link=LINKED');
    expect(callTo('POST', '/v1/me/identities/link/callback')?.body).toEqual({ state: 'link-state-1', code: 'abc' });
    expect(callTo('POST', '/v1/auth/oidc/sessions')).toBeUndefined();
  });

  it('lands on the profile with the code of a refused link, and with a state that is not its own', async () => {
    api.stub('POST', '/v1/me/identities/link', { status: 201, body: { authorizationUrl: 'http://127.0.0.1:4010/oidc/authorize?state=link-state-2', expiresAt: '2026-11-07T10:10:00.000Z' } });
    await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc' });
    api.stub('POST', '/v1/me/identities/link/callback', { status: 409, code: 'IDENTITY_ALREADY_LINKED' });
    const refused = await send(jar, '/auth/oidc/callback?state=link-state-2&code=abc');
    expect(refused.headers.get('location')).toBe('/profile?link=IDENTITY_ALREADY_LINKED');

    await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc' });
    const forged = await send(jar, '/auth/oidc/callback?state=someone-else&code=abc');
    expect(forged.headers.get('location')).toBe('/profile?link=LINK_STATE_INVALID');
  });

  async function startLink(state: string): Promise<void> {
    api.stub('POST', '/v1/me/identities/link', { status: 201, body: { authorizationUrl: `http://127.0.0.1:4010/oidc/authorize?state=${state}`, expiresAt: '2026-11-07T10:10:00.000Z' } });
    await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc' });
  }

  it('lands on the profile as cancelled when the provider answers an error, without asking the API', async () => {
    await startLink('link-state-3');
    const back = await send(jar, '/auth/oidc/callback?state=link-state-3&error=access_denied');
    expect(back.headers.get('location')).toBe('/profile?link=LINK_CANCELLED');
    expect(callTo('POST', '/v1/me/identities/link/callback')).toBeUndefined();
  });

  it('says a refusal it has no words for as UNKNOWN, never reflecting the code', async () => {
    await startLink('link-state-4');
    api.stub('POST', '/v1/me/identities/link/callback', { status: 409, code: 'SOMETHING_FROM_OUTSIDE' });
    const back = await send(jar, '/auth/oidc/callback?state=link-state-4&code=abc');
    expect(back.headers.get('location')).toBe('/profile?link=UNKNOWN');
  });

  it('lands on the login when the session ended during a link, saying so, and never reflects the code of the API', async () => {
    await startLink('link-state-5');
    api.stub('POST', '/v1/me/identities/link/callback', { status: 401, code: 'SOMETHING_FROM_OUTSIDE' });
    const ended = await send(jar, '/auth/oidc/callback?state=link-state-5&code=abc');
    expect(ended.headers.get('location')).toBe('/login?error=SESSION_ENDED');

    jar = await login();
    await startLink('link-state-6');
    api.stub('POST', '/v1/me/identities/link/callback', { status: 403, code: 'TENANT_SUSPENDED' });
    const suspended = await send(jar, '/auth/oidc/callback?state=link-state-6&code=abc');
    expect(suspended.headers.get('location')).toBe('/login?error=TENANT_SUSPENDED');
  });

  it('answers 502 to an attempt whose address has no state, and seals nothing a return could finish', async () => {
    api.stub('POST', '/v1/me/identities/link', { status: 201, body: { authorizationUrl: 'http://127.0.0.1:4010/oidc/authorize?response_type=code', expiresAt: '2026-11-07T10:10:00.000Z' } });
    const response = await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc' });
    expect(response.status).toBe(502);
    const back = await send(jar, '/auth/oidc/callback?state=anything&code=abc');
    expect(back.headers.get('location')).toBe('/login?error=LOGIN_STATE_INVALID');
    expect(callTo('POST', '/v1/me/identities/link/callback')).toBeUndefined();
  });

  it('unlinks an identity through the API, and forwards the refusals of ADR-0102 §4.5', async () => {
    api.stub('DELETE', '/v1/me/identities/dev-oidc', { status: 204 });
    expect((await mutate(jar, 'DELETE', '/api/me/identities/dev-oidc')).status).toBe(204);
    api.stub('DELETE', '/v1/me/identities/dev-oidc', { status: 409, code: 'CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED' });
    const refused = await mutate(jar, 'DELETE', '/api/me/identities/dev-oidc');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED' } });
  });

  it('refuses a provider name that is not one, and a link body with more than the provider, without asking the API', async () => {
    expect((await mutate(jar, 'DELETE', '/api/me/identities/Not_A_Slug')).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/me/identities/link', { provider: 'dev-oidc', redirectUri: 'https://evil.example' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the account notices', () => {
  const notice = { id: NOTICE, kind: 'AGENT_RENAMED', createdAt: '2026-11-07T10:00:00.000Z', readAt: null, rename: { provider: 'Google Workspace' } };
  it.each([
    ['a page of notices', '/api/me/account-notices?limit=20', '/v1/me/account-notices?limit=20', { items: [notice], nextCursor: null, unreadCount: 1 }],
    ['the unread count', '/api/me/account-notices/unread-count', '/v1/me/account-notices/unread-count', { unreadCount: 1 }],
  ])('reads %s from the API as the agent', async (_label, path, apiPath, answer) => {
    api.stub('GET', apiPath, { status: 200, body: answer });
    const response = await send(jar, path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
  });

  it('marks one read through the API', async () => {
    api.stub('POST', `/v1/me/account-notices/${NOTICE}/read`, { status: 204 });
    expect((await mutate(jar, 'POST', `/api/me/account-notices/${NOTICE}/read`, {})).status).toBe(204);
    expect(callTo('POST', `/v1/me/account-notices/${NOTICE}/read`)).toBeDefined();
  });
});

/** ADR-0103 §7, «IAs conectadas»: the agent's own OAuth grants of MCP clients, read and revoked through the SDK; which grant is the agent's is the API's to say. */
describe('the connected AIs', () => {
  const GRANT = '019a0000-0000-7000-8000-0000000000c1';
  const grants = { items: [{ id: GRANT, client: 'claude', clientName: 'Claude', connectedAt: '2026-11-07T13:05:00.000Z', lastActiveAt: null }] };

  it('reads the agent\'s grants from the API as the agent, and returns them as they are', async () => {
    api.stub('GET', '/v1/me/mcp-grants', { status: 200, body: grants });
    const response = await send(jar, '/api/me/mcp-grants');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(grants);
    expect(callTo('GET', '/v1/me/mcp-grants')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('revokes one through the API as the agent and answers 204 with no body', async () => {
    api.stub('DELETE', `/v1/me/mcp-grants/${GRANT}`, { status: 204 });
    const response = await mutate(jar, 'DELETE', `/api/me/mcp-grants/${GRANT}`);
    expect([response.status, await response.text()]).toEqual([204, '']);
    expect(callTo('DELETE', `/v1/me/mcp-grants/${GRANT}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards a 404 MCP_GRANT_NOT_FOUND of the API with its status and code', async () => {
    api.stub('DELETE', `/v1/me/mcp-grants/${GRANT}`, { status: 404, code: 'MCP_GRANT_NOT_FOUND' });
    const response = await mutate(jar, 'DELETE', `/api/me/mcp-grants/${GRANT}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'MCP_GRANT_NOT_FOUND' } });
  });

  it.each([
    ['a value that is not an id', 'not-an-id'],
    ['an id with something after it', `${GRANT}x`],
    ['an encoded path', encodeURIComponent('../profile')],
  ])('refuses %s with 422 before it reaches the API', async (_label, grantId) => {
    const response = await mutate(jar, 'DELETE', `/api/me/mcp-grants/${grantId}`);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['GET', '/api/me/mcp-grants'],
    ['DELETE', `/api/me/mcp-grants/${GRANT}`],
  ])('%s %s answers 401 without a session and asks nothing of the API', async (method, path) => {
    const response = await fetch(path, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });
});
