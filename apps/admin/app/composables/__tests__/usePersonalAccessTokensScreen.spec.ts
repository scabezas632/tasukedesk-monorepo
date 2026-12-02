// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { effectScope, ref } from 'vue';
import { toasts } from '../../utils/toasts';
import { usePersonalAccessTokensScreen } from '../usePersonalAccessTokensScreen';

const TOKEN = { id: 't1', agentId: 'a1', name: 'ci', prefix: 'abcd', createdAt: '2026-11-07T13:05:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: null };
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });

let api: Mock<(url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>>;
let answers: Record<string, (options?: { method?: string; body?: unknown }) => Promise<unknown>>;
let scope: ReturnType<typeof effectScope>;
let platformAdmin: boolean;

function mount() {
  scope = effectScope();
  return scope.run(() => usePersonalAccessTokensScreen())!;
}

beforeEach(() => {
  platformAdmin = true;
  toasts.value = [];
  answers = {
    'GET /api/personal-access-tokens-setting': () => Promise.resolve({ enabled: false, updatedAt: null }),
    'GET /api/agents?limit=100': () => Promise.resolve({ items: [{ id: 'a1', displayName: 'Ada', active: true }], nextCursor: null }),
    'GET /api/personal-access-tokens?limit=50': () => Promise.resolve({ items: [TOKEN], nextCursor: null }),
  };
  api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const answer = answers[`${options?.method ?? 'GET'} ${url}`];
    return answer === undefined ? Promise.reject(new Error(`unexpected ${options?.method ?? 'GET'} ${url}`)) : answer(options);
  });
  const fetched = (handler: () => Promise<unknown>) => {
    const data = ref<unknown>(null);
    const error = ref<unknown>();
    const refresh = async (): Promise<void> => {
      try {
        data.value = await handler();
        error.value = undefined;
      } catch (failure) {
        error.value = failure;
      }
    };
    void refresh();
    return { data, error, refresh, status: ref('success') };
  };
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useAsyncData', (_key: string, handler: () => Promise<unknown>) => fetched(handler));
  vi.stubGlobal('useWorkspace', () => ({ me: { status: ref('success'), error: ref(undefined), refresh: vi.fn() }, agent: ref({ id: 'me', platformAdmin }), organizationPending: ref(false) }));
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, te: () => false }));
});
afterEach(() => {
  scope?.stop();
  vi.unstubAllGlobals();
});

// ADR-0131 §4: what the organization's page of personal access tokens reads and sends.
describe('the personal access tokens screen of the organization', () => {
  it('reads the switch, the agents and the first page of every agent’s tokens for the platform admin', async () => {
    const screen = mount();
    await flushPromises();
    expect(screen.enabled.value).toBe(false);
    expect(screen.agents.value).toEqual([{ id: 'a1', displayName: 'Ada', active: true }]);
    expect(screen.meId.value).toBe('me'); // ADR-0134 §3: the logged-in agent, first in the agent filter
    expect(screen.list.state.items).toEqual([TOKEN]);
    expect(screen.screen.value).toEqual({ state: 'ready' });
  });

  it('asks the API for nothing when the agent is not a platform admin, and says it is forbidden', async () => {
    platformAdmin = false;
    const screen = mount();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(screen.screen.value).toEqual({ state: 'forbidden' });
  });

  it('filters the list by agent', async () => {
    answers['GET /api/personal-access-tokens?limit=50&agentId=a1'] = () => Promise.resolve({ items: [], nextCursor: null });
    const screen = mount();
    await flushPromises();
    screen.filter.value = 'a1';
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/personal-access-tokens?limit=50&agentId=a1');
  });

  it('turns the organization switch on through the BFF, shows the answer and says so', async () => {
    answers['PUT /api/personal-access-tokens-setting'] = () => Promise.resolve({ enabled: true, updatedAt: '2026-12-02T10:00:00.000Z' });
    const screen = mount();
    await flushPromises();
    await screen.setEnabled(true);
    expect(api).toHaveBeenCalledWith('/api/personal-access-tokens-setting', { method: 'PUT', body: { enabled: true } });
    expect(screen.enabled.value).toBe(true);
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual([['success', 'platform.personalAccessTokens.switch.on']]);
    expect(screen.switching.value).toBe(false);
  });

  it('says the switch could not change, and reads it again so the page shows what the API has', async () => {
    answers['PUT /api/personal-access-tokens-setting'] = () => Promise.reject(refusal(403, 'INSUFFICIENT_ROLE'));
    const screen = mount();
    await flushPromises();
    await screen.setEnabled(true);
    expect(screen.enabled.value).toBe(false);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    expect(api.mock.calls.filter(([url, options]) => url === '/api/personal-access-tokens-setting' && options === undefined)).toHaveLength(2);
  });

  it('revokes a token of any agent, reads the list again and says so', async () => {
    answers['POST /api/personal-access-tokens/t1/revocation'] = () => Promise.resolve(null);
    const screen = mount();
    await flushPromises();
    expect(await screen.revoke(TOKEN)).toEqual({ ok: true });
    await flushPromises();
    expect(api.mock.calls.filter(([url]) => url === '/api/personal-access-tokens?limit=50')).toHaveLength(2);
    expect(toasts.value.map((toast) => [toast.kind, toast.message])).toEqual([['success', 'platform.personalAccessTokens.revoked']]);
  });

  it('hands back the code of a revocation the API refused, and changes nothing', async () => {
    answers['POST /api/personal-access-tokens/t1/revocation'] = () => Promise.reject(refusal(404, 'PERSONAL_ACCESS_TOKEN_NOT_FOUND'));
    const screen = mount();
    await flushPromises();
    expect(await screen.revoke(TOKEN)).toEqual({ ok: false, code: 'PERSONAL_ACCESS_TOKEN_NOT_FOUND' });
    expect(toasts.value).toEqual([]);
  });
});
