// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, effectScope, ref } from 'vue';
import type { AgentMe, AgentPreferences } from '@tasuke/sdk';
import { followAgentPreferences, forgetAgentPreferences, useAgentPreferences } from '../useAgentPreferences';
import { LOCALE_COOKIE_KEY, readStoredLocale } from '../../utils/agent-preferences';
import { displayTimeZone, setDisplayTimeZone } from '../../utils/format';
import { setSlaTimeFormat, slaTimeFormat } from '../../utils/sla-time-format';
import { LAYOUT_STORAGE_KEY } from '../../utils/inbox-layout';
import { THEME_STORAGE_KEY } from '../../utils/theme-preference';

const defaults: AgentPreferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} };
let next = 0;
const agentWith = (preferences: AgentPreferences) => ({ kind: 'AGENT', id: `agent-${++next}`, displayName: 'Ana', platformAdmin: false, memberships: [], teamIds: [], preferences }) as unknown as AgentMe;

let me: ReturnType<typeof ref<AgentMe | undefined>>;
let status: ReturnType<typeof ref<'idle' | 'pending' | 'success' | 'error'>>;
let locale: ReturnType<typeof ref<string>>;
let api: ReturnType<typeof vi.fn<(url: string, options: { body: Partial<AgentPreferences> }) => Promise<AgentPreferences>>>;
let scope: ReturnType<typeof effectScope>;

/** This browser's copy of the language, the i18n module's cookie, as another tab of the panel (or the module itself) writes it. */
const storeLocale = (code: string): void => void (document.cookie = `${LOCALE_COOKIE_KEY}=${code}; path=/`);
const clearStoredLocale = (): void => void (document.cookie = `${LOCALE_COOKIE_KEY}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`);

beforeEach(() => {
  window.localStorage.clear();
  clearStoredLocale();
  forgetAgentPreferences();
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['es-CL', 'es']);
  me = ref<AgentMe | undefined>();
  status = ref<'idle' | 'pending' | 'success' | 'error'>('pending');
  locale = ref('es');
  api = vi.fn((_url: string, options: { body: Partial<AgentPreferences> }) => Promise.resolve<AgentPreferences>({ ...(me.value?.preferences ?? defaults), ...options.body }));
  vi.stubGlobal('useApi', () => api);
  vi.stubGlobal('useWorkspace', () => ({ me: { status }, agent: computed(() => me.value) }));
  // As the i18n module's `setLocale`: the language of the panel and this browser's copy of it, the cookie.
  vi.stubGlobal('useI18n', () => ({ locale, setLocale: (code: string) => Promise.resolve(void (storeLocale(code), (locale.value = code))) }));
  scope = effectScope();
});
afterEach(() => {
  scope.stop();
  setDisplayTimeZone(null); // a module-level zone: never left for the next test, even when an assertion failed
  setSlaTimeFormat(undefined);
  window.localStorage.clear();
  clearStoredLocale();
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
    await expect(saving).resolves.toMatchObject({ kind: 'saved', preferences: { locale: 'en' } });
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { locale: 'en' } });
    expect(locale.value).toBe('en');
  });
  it('starts the writes itself on a read that the watcher of useAgentPreferences does not see (same agent, preferences read again)', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    follow();
    const agent = agentWith(defaults);
    me.value = agent;
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(1);
    forgetAgentPreferences(); // the writes are let go while the same agent stays signed in
    window.localStorage.removeItem(`tasuke.preferences.migrated.${agent.id}`);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    me.value = { ...agent, preferences: { ...defaults } }; // same id, preferences still there: only the layout's own watcher runs
    await flushPromises();
    expect(scope.run(() => useAgentPreferences())!.writes.value).toBeDefined();
    expect(api).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenLastCalledWith('/api/me/preferences', { method: 'PATCH', body: { theme: 'dark' } });
  });
  it('shows dates in the agent’s time zone once the API says it (ADR-0102 §5.4)', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-zone', '1');
    follow();
    me.value = { ...agentWith({ ...defaults, timeZone: 'Asia/Tokyo' }), id: 'agent-zone' };
    await flushPromises();
    expect(displayTimeZone()).toBe('Asia/Tokyo');
  });

  it('writes the SLA time in the agent’s format once the API says it, and in the time left before (ADR-0139)', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-sla', '1');
    follow();
    expect(slaTimeFormat()).toBe('relative');
    me.value = { ...agentWith({ ...defaults, slaTimeFormat: 'dateTime' }), id: 'agent-sla' };
    await flushPromises();
    expect(slaTimeFormat()).toBe('dateTime');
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
    await expect(theme).resolves.toMatchObject({ kind: 'saved', preferences: { theme: 'dark', locale: 'en' } });
    expect(preferences.value).toMatchObject({ theme: 'dark', locale: 'en' });
  });

  it('shows the inbox layout chosen before the API answers (the copy is reactive)', async () => {
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    expect(preferences.value.inboxLayout).toBe('table');
    void save({ inboxLayout: 'kanban' }); // never sent here: let go, without a refusal, when the next test forgets the preferences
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

  it('refuses an early change when the read of the agent fails, and puts this browser’s copy back', async () => {
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    const saving = save({ theme: 'dark' });
    expect(preferences.value.theme).toBe('dark');
    status.value = 'error';
    await expect(saving).rejects.toThrow('preferences not loaded');
    expect(preferences.value.theme).toBe('system');
    expect(api).not.toHaveBeenCalled();
  });

  it('refuses an early change when the read answers without preferences, and a later change at once', async () => {
    follow();
    const { save } = scope.run(() => useAgentPreferences())!;
    const saving = save({ inboxLayout: 'kanban' });
    me.value = { ...agentWith(defaults), preferences: undefined };
    status.value = 'success';
    await expect(saving).rejects.toThrow('preferences not loaded');
    await expect(save({ theme: 'dark' })).rejects.toThrow('preferences not loaded');
    expect(scope.run(() => useAgentPreferences())!.preferences.value).toMatchObject({ theme: 'system', inboxLayout: 'table' });
    expect(api).not.toHaveBeenCalled();
  });

  it('lets an early change go without refusing it when the agent’s preferences are let go (sign-out, another agent): nobody is told, and nothing is sent for it later', async () => {
    window.localStorage.setItem('tasuke.preferences.migrated.agent-next', '1');
    follow();
    const saving = scope.run(() => useAgentPreferences())!.save({ theme: 'dark' }); // no catch: a caller that leaves one out meets no rejection
    forgetAgentPreferences();
    await expect(saving).resolves.toEqual({ kind: 'forgotten' });
    me.value = { ...agentWith(defaults), id: 'agent-next' };
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
  });

  it('puts this browser’s stored copy back when the read fails after an early change reached it', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    const saving = save({ theme: 'dark' });
    await flushPromises();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark'); // the layout applied it, on this browser's copy too
    status.value = 'error';
    await expect(saving).rejects.toThrow('preferences not loaded');
    await flushPromises();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(preferences.value.theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('keeps an early layout in this browser’s copy at once, and puts it back when the read answers without preferences', async () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'table');
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    const saving = save({ inboxLayout: 'kanban' });
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('kanban'); // for the next first paint, without waiting for the layout
    me.value = { ...agentWith(defaults), preferences: undefined };
    status.value = 'success';
    await expect(saving).rejects.toThrow('preferences not loaded');
    await flushPromises();
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('table');
    expect(preferences.value.inboxLayout).toBe('table');
  });

  it('puts this browser’s stored copy back when the preferences are let go after an early change reached it', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'table');
    follow();
    const saving = scope.run(() => useAgentPreferences())!.save({ theme: 'dark', inboxLayout: 'kanban' });
    await flushPromises();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('kanban');
    forgetAgentPreferences();
    await expect(saving).resolves.toEqual({ kind: 'forgotten' });
    await flushPromises();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('table');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('leaves a value stored since by something else (another tab) when it puts this browser’s copy back', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'table');
    follow();
    const saving = scope.run(() => useAgentPreferences())!.save({ theme: 'dark', inboxLayout: 'kanban' });
    await flushPromises();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'system'); // another tab of the panel, after the early change
    status.value = 'error';
    await expect(saving).rejects.toThrow('preferences not loaded');
    await flushPromises();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('table');
  });

  it.each([
    ['the read fails', () => void (status.value = 'error')],
    [
      'the read answers without preferences',
      () => {
        me.value = { ...agentWith(defaults), preferences: undefined };
        status.value = 'success';
      },
    ],
    ['the preferences are let go (sign-out, another agent)', () => forgetAgentPreferences()],
  ])('puts the language and its cookie back when %s after an early change of the language', async (_, endEarly) => {
    storeLocale('es');
    follow();
    const { preferences, save } = scope.run(() => useAgentPreferences())!;
    const saving = save({ locale: 'en' }).catch(() => undefined); // refused or forgotten: what each path answers is pinned above
    await flushPromises();
    expect(locale.value).toBe('en');
    expect(readStoredLocale()).toBe('en'); // the layout applied it through the i18n module, on its cookie too
    endEarly();
    await saving;
    await flushPromises();
    expect(locale.value).toBe('es');
    expect(readStoredLocale()).toBe('es');
    expect(preferences.value.locale).toBe('es');
  });

  it('leaves a language chosen since by something else (another tab) when it puts this browser’s copy back', async () => {
    storeLocale('es');
    follow();
    const saving = scope.run(() => useAgentPreferences())!.save({ locale: 'en' });
    await flushPromises();
    storeLocale('es'); // another tab of the panel chose Spanish after the early change: the cookie is no longer the early change's
    status.value = 'error';
    await expect(saving).rejects.toThrow('preferences not loaded');
    await flushPromises();
    expect(readStoredLocale()).toBe('es');
    expect(locale.value).toBe('en'); // not switched by the refusal: the language is left as it is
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
