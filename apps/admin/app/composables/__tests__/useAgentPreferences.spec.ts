// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, effectScope, ref } from 'vue';
import type { AgentMe, AgentPreferences } from '@tasuke/sdk';
import { followAgentPreferences, forgetAgentPreferences, useAgentPreferences } from '../useAgentPreferences';
import { displayTimeZone, setDisplayTimeZone } from '../../utils/format';
import { LAYOUT_STORAGE_KEY } from '../../utils/inbox-layout';
import { THEME_STORAGE_KEY } from '../../utils/theme-preference';

const defaults: AgentPreferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, notifications: {} };
let next = 0;
const agentWith = (preferences: AgentPreferences) => ({ kind: 'AGENT', id: `agent-${++next}`, displayName: 'Ana', platformAdmin: false, memberships: [], teamIds: [], preferences }) as unknown as AgentMe;

let me: ReturnType<typeof ref<AgentMe | undefined>>;
let locale: ReturnType<typeof ref<string>>;
let api: ReturnType<typeof vi.fn<(url: string, options: { body: Partial<AgentPreferences> }) => Promise<AgentPreferences>>>;
let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  window.localStorage.clear();
  forgetAgentPreferences();
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['es-CL', 'es']);
  me = ref<AgentMe | undefined>();
  locale = ref('es');
  api = vi.fn((_url: string, options: { body: Partial<AgentPreferences> }) => Promise.resolve<AgentPreferences>({ ...(me.value?.preferences ?? defaults), ...options.body }));
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useWorkspace', () => ({ agent: computed(() => me.value) }));
  vi.stubGlobal('useI18n', () => ({ locale, setLocale: (code: string) => Promise.resolve(void (locale.value = code)) }));
  scope = effectScope();
});
afterEach(() => {
  scope.stop();
  setDisplayTimeZone(null); // a module-level zone: never left for the next test, even when an assertion failed
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const follow = () => scope.run(() => followAgentPreferences());

describe('the panel follows the agent’s preferences from the API (ADR-0102 §5.1)', () => {
  it('paints from this browser’s copy until GET /v1/me answers, then the API’s value wins and the copy follows it', async () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'kanban');
    window.localStorage.setItem('tasuke.preferences.migrated.agent-1', '1');
    follow();
    const { preferences } = scope.run(() => useAgentPreferences())!;
    expect(preferences.value.inboxLayout).toBe('kanban');
    me.value = { ...agentWith({ ...defaults, theme: 'dark', locale: 'en', inboxDensity: 'compact' }), id: 'agent-1' };
    await flushPromises();
    expect(preferences.value).toMatchObject({ theme: 'dark', locale: 'en', inboxLayout: 'table', inboxDensity: 'compact' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(locale.value).toBe('en');
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('table');
    expect(window.localStorage.getItem('tasuke.inbox.density')).toBe('compact');
    expect(api).not.toHaveBeenCalled();
  });

  it('moves the older choices of this browser to the API once, while it holds the defaults', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'kanban');
    follow();
    const agent = agentWith(defaults);
    me.value = agent;
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { theme: 'dark', inboxLayout: 'kanban' } });
    expect(window.localStorage.getItem(`tasuke.preferences.migrated.${agent.id}`)).toBe('1');
    expect(scope.run(() => useAgentPreferences())!.preferences.value).toMatchObject({ theme: 'dark', inboxLayout: 'kanban' });
    me.value = { ...agent }; // read again: nothing is moved twice
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('never overwrites a value the agent already chose, and keeps the API’s', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    follow();
    me.value = agentWith({ ...defaults, theme: 'light' });
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('tries the move again at the next load when the API refuses it', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    api.mockImplementationOnce(() => Promise.reject(new Error('down')));
    follow();
    const agent = agentWith(defaults);
    me.value = agent;
    await flushPromises();
    expect(window.localStorage.getItem(`tasuke.preferences.migrated.${agent.id}`)).toBeNull();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark'); // the older choice stays for the next try
  });

  it('saves a change from the rail through the same preferences: it shows at once and goes to PATCH /v1/me/preferences', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-rail', '1');
    follow();
    me.value = { ...agentWith(defaults), id: 'agent-rail' };
    await flushPromises();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    const saving = save({ locale: 'en' });
    expect(preferences.value.locale).toBe('en');
    await saving;
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { locale: 'en' } });
    expect(locale.value).toBe('en');
  });
  it('shows dates in the agent’s time zone once the API says it (ADR-0102 §5.4)', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-zone', '1');
    follow();
    me.value = { ...agentWith({ ...defaults, timeZone: 'Asia/Tokyo' }), id: 'agent-zone' };
    await flushPromises();
    expect(displayTimeZone()).toBe('Asia/Tokyo');
  });
});

describe('a change made before GET /v1/me answers (the rail, the inbox)', () => {
  it('applies the theme and the language at once, without refusing, and sends them once the preferences load', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-early', '1');
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    const theme = save({ theme: 'dark' });
    const language = save({ locale: 'en' });
    let refused = false;
    void Promise.all([theme, language]).catch(() => (refused = true));
    await flushPromises();
    expect(preferences.value).toMatchObject({ theme: 'dark', locale: 'en' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(locale.value).toBe('en');
    expect(api).not.toHaveBeenCalled();
    expect(refused).toBe(false);

    me.value = { ...agentWith(defaults), id: 'agent-early' };
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { theme: 'dark', locale: 'en' } });
    await expect(theme).resolves.toMatchObject({ theme: 'dark', locale: 'en' });
    expect(preferences.value).toMatchObject({ theme: 'dark', locale: 'en' });
  });

  it('shows the inbox layout chosen before the API answers (the copy is reactive)', async () => {
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    expect(preferences.value.inboxLayout).toBe('table');
    void save({ inboxLayout: 'kanban' });
    expect(preferences.value.inboxLayout).toBe('kanban');
    await flushPromises();
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('kanban');
  });

  it('sends an early change once, not again as a move of this browser’s older choices', async () => {
    follow();
    void scope.run(() => useAgentPreferences())!.save({ inboxLayout: 'kanban' });
    await flushPromises();
    me.value = agentWith(defaults);
    await flushPromises();
    expect(api.mock.calls.map(([, options]) => options.body)).toEqual([{ inboxLayout: 'kanban' }]);
  });

  it('settles an early change with the refusal of the API once it is sent', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-refused', '1');
    api.mockImplementationOnce(() => Promise.reject(new Error('refused')));
    follow();
    const saving = scope.run(() => useAgentPreferences())!.save({ theme: 'dark' });
    me.value = { ...agentWith(defaults), id: 'agent-refused' };
    await expect(saving).rejects.toThrow('refused');
    expect(scope.run(() => useAgentPreferences())!.preferences.value.theme).toBe('system');
  });
});
