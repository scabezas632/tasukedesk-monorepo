import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the SLA policies (ADR-0060) as the panel meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, pass it to the API through
 * the SDK as the agent, and forward the answer or the Problem Details as they are; unique names, the limit and the default policy are the API's to judge.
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

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const POLICY = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const targets = (first: number, resolution: number) => ({ firstResponseMinutes: first, resolutionMinutes: resolution });
const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
const policy = {
  name: 'Premium',
  customerTargets: { URGENT: targets(30, 240), HIGH: targets(60, 480), NORMAL: targets(240, 960), LOW: targets(480, 1920) },
  defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
  levelTargets: [{ level: 3, targets: { URGENT: level(15, 120), HIGH: level(60, 300), NORMAL: level(120, 600), LOW: level(240, 1200) } }],
};
const base = `/products/${PRODUCT}/sla`;

describe('the SLA policies of a product (ADR-0060)', () => {
  it('reads the policies as the API answers them, for any agent with a role in the product', async () => {
    const list = { defaultPolicyId: POLICY, items: [{ id: POLICY, isDefault: true, ...policy }] };
    api.stub('GET', `/v1${base}/policies`, { status: 200, body: list });
    const response = await send(jar, `/api${base}/policies`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
    expect(callTo('GET', `/v1${base}/policies`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('creates a policy with the same request as the agent, and answers its id', async () => {
    api.stub('POST', `/v1${base}/policies`, { status: 201, body: { id: POLICY } });
    const response = await mutate(jar, 'POST', `/api${base}/policies`, policy);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: POLICY });
    expect(callTo('POST', `/v1${base}/policies`)?.body).toEqual(policy);
  });

  it('replaces a policy, deletes one and marks the default, answering 204', async () => {
    api.stub('PUT', `/v1${base}/policies/${POLICY}`, { status: 204 });
    api.stub('DELETE', `/v1${base}/policies/${POLICY}`, { status: 204 });
    api.stub('PUT', `/v1${base}/default-policy`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api${base}/policies/${POLICY}`, policy)).status).toBe(204);
    expect((await mutate(jar, 'DELETE', `/api${base}/policies/${POLICY}`)).status).toBe(204);
    expect((await mutate(jar, 'PUT', `/api${base}/default-policy`, { policyId: POLICY })).status).toBe(204);
    expect(callTo('PUT', `/v1${base}/policies/${POLICY}`)?.body).toEqual(policy);
    expect(callTo('DELETE', `/v1${base}/policies/${POLICY}`)).toBeDefined();
    expect(callTo('PUT', `/v1${base}/default-policy`)?.body).toEqual({ policyId: POLICY });
  });

  it.each([
    ['a field it does not know', { ...policy, extra: true }],
    ['no name', { ...policy, name: undefined }],
    ['an empty name', { ...policy, name: '' }],
    ['a name longer than the API reads', { ...policy, name: 'P'.repeat(201) }],
    ['a target of zero minutes', { ...policy, customerTargets: { ...policy.customerTargets, LOW: targets(0, 60) } }],
    ['a level row below level 2', { ...policy, levelTargets: [{ ...policy.levelTargets[0], level: 1 }] }],
  ])('refuses a policy with %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', `/api${base}/policies`, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('refuses ids that are not ids, and a default without a policy', async () => {
    expect((await send(jar, '/api/products/acme/sla/policies')).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api${base}/policies/premium`, policy)).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `/api${base}/policies/premium`)).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api${base}/default-policy`, { policyId: null })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['INVALID_SLA_POLICY_NAME', 422, 'POST', `${base}/policies`, policy],
    ['SLA_POLICY_NAME_TAKEN', 409, 'POST', `${base}/policies`, policy],
    ['SLA_POLICY_LIMIT_REACHED', 409, 'POST', `${base}/policies`, policy],
    ['INVALID_SLA_SETTINGS', 422, 'PUT', `${base}/policies/${POLICY}`, policy],
    ['SLA_POLICY_NOT_FOUND', 404, 'PUT', `${base}/policies/${POLICY}`, policy],
    ['DEFAULT_SLA_POLICY_NOT_DELETABLE', 409, 'DELETE', `${base}/policies/${POLICY}`, undefined],
    ['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 403, 'PUT', `${base}/default-policy`, { policyId: POLICY }],
    ['COMPANY_NOT_FOUND', 404, 'PUT', `${base}/companies/${COMPANY}`, { policyId: POLICY }],
  ] as const)('forwards %s with its status, so the panel can say why in words', async (code, status, method, path, body) => {
    api.stub(method, `/v1${path}`, { status, code });
    const response = await mutate(jar, method, `/api${path}`, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });

  it.each([
    ['GET', `${base}/policies`],
    ['POST', `${base}/policies`],
    ['PUT', `${base}/companies/${COMPANY}`],
  ])('%s %s without a session answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(`/api${path}`, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a write without the CSRF header', async () => {
    const response = await send(jar, `/api${base}/default-policy`, { method: 'PUT', body: JSON.stringify({ policyId: POLICY }), headers: { 'content-type': 'application/json' } });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the companies of the SLA policies (ADR-0060 §3, §6)', () => {
  it('reads every page of the assigned companies as one list', async () => {
    const first = { companyId: COMPANY, companyName: 'Acme', policyId: POLICY, policyName: 'Premium' };
    const second = { ...first, companyId: '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10', companyName: 'Initech' };
    api.stub('GET', `/v1${base}/companies?limit=100`, { status: 200, body: { items: [first], nextCursor: 'c2' } });
    api.stub('GET', `/v1${base}/companies?limit=100&cursor=c2`, { status: 200, body: { items: [second], nextCursor: null } });
    const response = await send(jar, `/api${base}/companies`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [first, second] });
  });

  it('assigns a policy to a company, and clears it with null', async () => {
    api.stub('PUT', `/v1${base}/companies/${COMPANY}`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api${base}/companies/${COMPANY}`, { policyId: POLICY })).status).toBe(204);
    expect(callTo('PUT', `/v1${base}/companies/${COMPANY}`)?.body).toEqual({ policyId: POLICY });
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `/api${base}/companies/${COMPANY}`, { policyId: null })).status).toBe(204);
    expect(callTo('PUT', `/v1${base}/companies/${COMPANY}`)?.body).toEqual({ policyId: null });
  });

  it('refuses an assignment with no policy field, or a company that is not an id', async () => {
    expect((await mutate(jar, 'PUT', `/api${base}/companies/${COMPANY}`, {})).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api${base}/companies/acme`, { policyId: null })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('reads the policy a company has in each product of the agent', async () => {
    const answer = { items: [{ productId: PRODUCT, productName: 'Uno', policyId: POLICY, policyName: 'Estándar', assigned: false }] };
    api.stub('GET', `/v1/companies/${COMPANY}/sla-policies`, { status: 200, body: answer });
    const response = await send(jar, `/api/companies/${COMPANY}/sla-policies`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('GET', `/v1/companies/${COMPANY}/sla-policies`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards COMPANY_NOT_FOUND for the page of a company, and refuses an id that is not one', async () => {
    api.stub('GET', `/v1/companies/${COMPANY}/sla-policies`, { status: 404, code: 'COMPANY_NOT_FOUND' });
    const response = await send(jar, `/api/companies/${COMPANY}/sla-policies`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'COMPANY_NOT_FOUND' } });
    api.clearCalls();
    expect((await send(jar, '/api/companies/acme/sla-policies')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
