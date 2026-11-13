import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, describe, expect, it } from 'vitest';
import { login, send } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The installed version, shown at the foot of the rail. It is baked into the build from TASUKE_VERSION and kept in the private runtimeConfig: only a signed-in agent reads it,
 * through `/api/version`, and no page payload carries it, the login page's included (no version before authentication).
 */
const VERSION = '9.8.7-version-test';
process.env.TASUKE_VERSION = VERSION; // read by nuxt.config.ts while the panel is built below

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

describe('the installed version', () => {
  it('is given to a signed-in agent', async () => {
    const jar = await login();
    const response = await send(jar, '/api/version');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: VERSION });
  });

  it('refuses an anonymous request with 401', async () => {
    const response = await fetch('/api/version');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'AUTHENTICATION_REQUIRED' } });
  });

  it('is not in the login page or its payload', async () => {
    const response = await fetch('/login', { headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' } });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('id="__nuxt"');
    expect(body).not.toContain(VERSION);
  });
});
