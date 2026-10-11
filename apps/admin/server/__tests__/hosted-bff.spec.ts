import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setup, url } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeApi } from './support/fake-api';
import { panelTestEnv } from './support/panel-env';

/**
 * S9, a hosted panel (`NUXT_PANEL_BASE_URL`): the built Nuxt server against a stand-in for the API, asked with the `Host` header a browser sends to each subdomain. Its own file:
 * the environment of a built server is fixed per file. `acme` is an organization the API knows; `down` stands for an API that cannot answer; any other slug is unknown to it
 * (reserved and suspended ones look the same from here: the API answers them all 404). The lookup is cached per process, so each test uses its own slugs.
 */
const api = await startFakeApi();
afterAll(() => api.close());

const BASE = 'https://desk.test';
await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: 240_000,
  env: panelTestEnv({ NUXT_TASUKE_API_URL: api.url, NUXT_PANEL_BASE_URL: BASE }),
});

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** A request as a browser sends it to `host` (the server listens on 127.0.0.1; only the `Host` header says which organization). */
function hit(host: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url(path));
    const req = request({ host: target.hostname, port: target.port, path: target.pathname + target.search, method: init.method ?? 'GET', headers: { host, ...init.headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}
const page = { accept: 'text/html', 'sec-fetch-mode': 'navigate' };
const json = (answer: Answer): unknown => JSON.parse(answer.body) as unknown;
const lookups = (slug: string): number => api.count(`/v1/tenants/by-slug/${slug}`);

beforeEach(() => {
  api.reset();
  api.stub('GET', '/v1/tenants/by-slug/acme', { status: 200, body: { slug: 'acme', name: 'Acme Corp' } });
  api.stub('GET', '/v1/tenants/by-slug/down', { status: 503, code: 'UNKNOWN' });
  api.stub('GET', '/v1/auth/sign-in-options?tenant=acme', { status: 200, body: { items: [] } });
});

describe('the organization of a subdomain (S9)', () => {
  it('serves an organization the API knows, and tells the SPA its slug and name', async () => {
    expect(json(await hit('acme.desk.test', '/api/organization'))).toEqual({ mode: 'HOSTED', kind: 'ORGANIZATION', slug: 'acme', name: 'Acme Corp' });
    const login = await hit('acme.desk.test', '/login', { headers: page });
    expect(login.status).toBe(200);
    expect(login.body).toContain('<div id="__nuxt"');
  });

  it('asks the API once a minute per organization, not on every request', async () => {
    api.stub('GET', '/v1/tenants/by-slug/initech', { status: 200, body: { slug: 'initech', name: 'Initech' } });
    for (let i = 0; i < 3; i++) await hit('initech.desk.test', '/api/organization');
    expect(lookups('initech')).toBe(1);
  });

  it('answers an unknown organization with the same 404 everywhere, and never asks the API to sign anybody in', async () => {
    const slug = 'globex';
    const shell = await hit(`${slug}.desk.test`, '/login', { headers: page });
    expect(shell.status).toBe(404);
    expect(shell.body).toContain('<div id="__nuxt"'); // the SPA says why, with a link to the form
    const organization = await hit(`${slug}.desk.test`, '/api/organization');
    expect(organization.status).toBe(404);
    expect(json(organization)).toMatchObject({ data: { code: 'ORGANIZATION_NOT_FOUND', baseUrl: BASE } });
    for (const path of ['/api/auth/providers', '/api/auth/login/dev-idp']) {
      const answer = await hit(`${slug}.desk.test`, path);
      expect(answer.status).toBe(404);
      expect(json(answer)).toMatchObject({ data: { code: 'ORGANIZATION_NOT_FOUND' } });
    }
    expect((await hit(`${slug}.desk.test`, '/auth/oidc/callback?state=s&code=c', { headers: page })).status).toBe(404); // a navigation: Nitro's error page
    expect(api.calls.filter((call) => call.path.startsWith('/v1/auth/'))).toEqual([]);
  });

  it('fails closed with a 503 when the API cannot say whether the organization exists, and asks again next time', async () => {
    const shell = await hit('down.desk.test', '/', { headers: page });
    expect(shell.status).toBe(503);
    expect(json(await hit('down.desk.test', '/api/organization'))).toMatchObject({ data: { code: 'ORGANIZATION_UNAVAILABLE' } });
    expect((await hit('down.desk.test', '/api/auth/providers')).status).toBe(503);
    expect(lookups('down')).toBe(3);
  });

  it.each([
    ['another domain', 'acme.example.org'],
    ['two labels under the base', 'a.acme.desk.test'],
    ['another port', 'acme.desk.test:8443'],
    ['a label that is no slug', 'ac_me.desk.test'],
  ])('answers %s with the 404 page without asking the API', async (_, host) => {
    expect((await hit(host, '/login', { headers: page })).status).toBe(404);
    expect((await hit(host, '/api/me')).status).toBe(404);
    expect(api.calls).toEqual([]);
  });

  it('reads the Host header only, never X-Forwarded-Host', async () => {
    const answer = await hit('globex2.desk.test', '/api/organization', { headers: { 'x-forwarded-host': 'acme.desk.test' } });
    expect(answer.status).toBe(404);
    expect(lookups('acme')).toBe(0);
  });

  it('serves the static files of the shell on any host, with their own status', async () => {
    const shell = await hit('globex3.desk.test', '/login', { headers: page });
    const asset = /src="(\/_nuxt\/[^"]+\.js)"/.exec(shell.body)?.[1];
    expect(asset).toBeDefined();
    expect((await hit('globex3.desk.test', asset ?? '')).status).toBe(200);
  });
});

describe('the base domain (S9, Q16)', () => {
  it('tells the SPA it is the base domain and where it is, for the form that sends a person to their organization', async () => {
    expect(json(await hit('desk.test', '/api/organization'))).toEqual({ mode: 'HOSTED', kind: 'BASE', baseUrl: BASE });
    const root = await hit('desk.test', '/', { headers: page });
    expect(root.status).toBe(200); // the form, not a redirect to a login nobody can use here
    expect(root.headers.location).toBeUndefined();
  });

  it('serves no sign-in and no workspace: every other BFF route is a 404, without asking the API', async () => {
    for (const [method, path] of [['GET', '/api/auth/providers'], ['GET', '/api/auth/login/dev-idp'], ['GET', '/api/me'], ['POST', '/api/auth/callback']] as const) {
      const answer = await hit('desk.test', path, { method });
      expect(answer.status).toBe(404);
      expect(json(answer)).toMatchObject({ data: { code: 'ORGANIZATION_NOT_FOUND' } });
    }
    expect(api.calls).toEqual([]);
  });
});
