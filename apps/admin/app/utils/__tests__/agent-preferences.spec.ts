import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AgentPreferences } from '@tasuke/sdk';
import { browserLocaleOf, isMigrated, localPreferences, LOCALE_COOKIE_KEY, markMigrated, migrationOf, readStoredDensity, readStoredLocale, storeInboxCopy } from '../agent-preferences';
import { LAYOUT_STORAGE_KEY } from '../inbox-layout';
import { THEME_STORAGE_KEY } from '../theme-preference';

const defaults: AgentPreferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} };
const none = { theme: undefined, layout: undefined, locale: undefined, browserLocale: undefined } as const;

function memory(entries: Record<string, string> = {}) {
  const values = new Map(Object.entries(entries));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

describe('moving this browser’s older choices to the API once (ADR-0102 §5.1)', () => {
  it('moves the theme, the layout and a picked language while the API holds the defaults', () => {
    expect(migrationOf(defaults, { theme: 'dark', layout: 'kanban', locale: 'en', browserLocale: 'es' })).toEqual({ theme: 'dark', inboxLayout: 'kanban', locale: 'en' });
  });

  it('never overwrites a value the agent already chose', () => {
    const chosen: AgentPreferences = { ...defaults, theme: 'light', inboxLayout: 'kanban', locale: 'es' };
    expect(migrationOf(chosen, { theme: 'dark', layout: 'table', locale: 'en', browserLocale: 'es' })).toEqual({});
  });

  it('moves nothing that is only the default: no choice, the system theme, the table, the browser’s own language', () => {
    expect(migrationOf(defaults, none)).toEqual({});
    expect(migrationOf(defaults, { theme: 'system', layout: 'table', locale: 'es', browserLocale: 'es' })).toEqual({});
    expect(migrationOf(defaults, { ...none, locale: 'es', browserLocale: undefined })).toEqual({}); // a browser in another language opens in es
    expect(migrationOf(defaults, { ...none, locale: 'en', browserLocale: undefined })).toEqual({ locale: 'en' });
  });

  it('remembers, per agent, that the move was made', () => {
    const storage = memory();
    expect(isMigrated('a1', storage)).toBe(false);
    markMigrated('a1', storage);
    expect(isMigrated('a1', storage)).toBe(true);
    expect(isMigrated('a2', storage)).toBe(false);
  });
});

describe('this browser’s copy of the preferences', () => {
  it('paints from the copy until the API answers, else from the defaults', () => {
    expect(localPreferences('en', memory({ [THEME_STORAGE_KEY]: 'dark', [LAYOUT_STORAGE_KEY]: 'kanban', 'tasuke.inbox.density': 'compact' }))).toMatchObject({
      theme: 'dark',
      locale: 'en',
      inboxLayout: 'kanban',
      inboxDensity: 'compact',
    });
    expect(localPreferences(null, memory())).toEqual(defaults);
  });

  it('follows what the API holds for the inbox, and ignores what is not a density', () => {
    const storage = memory({ 'tasuke.inbox.density': 'roomy' });
    expect(readStoredDensity(storage)).toBeUndefined();
    storeInboxCopy({ inboxLayout: 'kanban', inboxDensity: 'compact' }, storage);
    expect(storage.values.get(LAYOUT_STORAGE_KEY)).toBe('kanban');
    expect(readStoredDensity(storage)).toBe('compact');
  });

  it('reads the language the browser asks for, when the panel has it', () => {
    expect(browserLocaleOf(['fr-FR', 'en-GB', 'es'])).toBe('en');
    expect(browserLocaleOf(['de'])).toBeUndefined();
  });

  it('reads the language this browser keeps in the cookie of the i18n module, when the panel has it', () => {
    expect(readStoredLocale('tasuke.other=1; tasuke_locale=en; theme=dark')).toBe('en');
    expect(readStoredLocale('tasuke_locale=es')).toBe('es');
    expect(readStoredLocale('tasuke_locale=fr')).toBeUndefined();
    expect(readStoredLocale('my_tasuke_locale=en')).toBeUndefined();
    expect(readStoredLocale('')).toBeUndefined();
  });

  it('names the cookie the i18n module is configured to keep the language in', () => {
    const config = readFileSync(fileURLToPath(new URL('../../../nuxt.config.ts', import.meta.url)), 'utf8');
    expect(config).toContain(`cookieKey: '${LOCALE_COOKIE_KEY}'`);
  });
});
