import type { AgentPreferences } from '@tasuke/sdk';
import { browserStorage, DEFAULT_LAYOUT, readStoredLayout, storeLayout } from './inbox-layout';
import type { Layout, LayoutStorage } from './inbox-layout';
import { DEFAULT_SLA_TIME_FORMAT } from './sla-time-format';
import { DEFAULT_THEME_PREFERENCE, readStoredThemePreference } from './theme-preference';
import type { ThemePreference } from './theme-preference';
import type { PreferenceChange } from './preference-writes';

/**
 * ADR-0102 §5.1: the preferences live in the API, on the agent. The panel keeps a copy in this browser only to paint before `GET /v1/me` answers (and when it cannot):
 * the theme (`tasuke.theme`, read by the head script, ADR-0097 §6), the locale (the `tasuke_locale` cookie of the i18n module), the inbox layout (`tasuke.inbox.layout`)
 * and its density (`tasuke.inbox.density`). Once the API answers, its value wins and the copy follows it.
 */

export const DENSITIES = ['comfortable', 'compact'] as const;
export type Density = (typeof DENSITIES)[number];
export const DEFAULT_DENSITY: Density = 'comfortable';
export const DENSITY_STORAGE_KEY = 'tasuke.inbox.density';
/** Set, per agent, once this browser's older choices were handed to the API: they are never handed over again. */
export const MIGRATED_STORAGE_KEY = 'tasuke.preferences.migrated';
/** The cookie the i18n module keeps this browser's language in: `detectBrowserLanguage.cookieKey` in `nuxt.config.ts`, which writes it through its `setLocale`. */
export const LOCALE_COOKIE_KEY = 'tasuke_locale';

const isDensity = (value: unknown): value is Density => typeof value === 'string' && (DENSITIES as readonly string[]).includes(value);

export function readStoredDensity(storage: LayoutStorage | null = browserStorage()): Density | undefined {
  try {
    const value = storage?.getItem(DENSITY_STORAGE_KEY);
    return isDensity(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function documentCookies(): string {
  try {
    return globalThis.document?.cookie ?? '';
  } catch {
    return ''; // cookies blocked: there is no copy to read
  }
}

/** This browser's copy of the panel's language, the i18n module's cookie, when it holds one the panel has. `cookies` is `document.cookie` as the browser gives it. */
export function readStoredLocale(cookies: string = documentCookies()): 'es' | 'en' | undefined {
  const pair = cookies.split(';').map((entry) => entry.trim()).find((entry) => entry.startsWith(`${LOCALE_COOKIE_KEY}=`));
  const value = pair?.slice(LOCALE_COOKIE_KEY.length + 1);
  return value === 'es' || value === 'en' ? value : undefined;
}

function write(storage: LayoutStorage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // a convenience only: the API holds the preference
  }
}

/** Keeps this browser's copy of what the API holds for the inbox (the theme keeps its own, `useThemePreference`). */
export function storeInboxCopy(preferences: Pick<AgentPreferences, 'inboxLayout' | 'inboxDensity'>, storage: LayoutStorage | null = browserStorage()): void {
  storeLayout(preferences.inboxLayout, storage);
  write(storage, DENSITY_STORAGE_KEY, preferences.inboxDensity);
}

/** What the panel shows until the API answers: this browser's copy, else the defaults. */
export function localPreferences(locale: 'es' | 'en' | null, storage: LayoutStorage | null = browserStorage()): AgentPreferences {
  return {
    theme: readStoredThemePreference(storage) ?? DEFAULT_THEME_PREFERENCE,
    locale,
    timeZone: null,
    inboxDensity: readStoredDensity(storage) ?? DEFAULT_DENSITY,
    inboxLayout: readStoredLayout(storage) ?? DEFAULT_LAYOUT,
    initialView: null,
    slaTimeFormat: DEFAULT_SLA_TIME_FORMAT,
    notifications: {},
  };
}

/** What this browser held before the preferences moved to the API. */
export interface OlderChoices {
  readonly theme: ThemePreference | undefined;
  readonly layout: Layout | undefined;
  /** The panel's language now, and the one the browser asks for: the panel's differs from what the browser asks for (else `es`) only when the agent picked it (the cookie). */
  readonly locale: 'es' | 'en' | undefined;
  readonly browserLocale: 'es' | 'en' | undefined;
}

/**
 * ADR-0102 §5.1: the one-time move of this browser's older choices to the API. Only a preference the API still holds at its default is moved, and only a choice that
 * differs from that default: a value the agent already chose (in another browser, on the profile) is never overwritten. Empty when there is nothing to move.
 */
export function migrationOf(server: AgentPreferences, older: OlderChoices): PreferenceChange {
  return {
    ...(server.theme === DEFAULT_THEME_PREFERENCE && older.theme !== undefined && older.theme !== DEFAULT_THEME_PREFERENCE ? { theme: older.theme } : {}),
    ...(server.inboxLayout === DEFAULT_LAYOUT && older.layout !== undefined && older.layout !== DEFAULT_LAYOUT ? { inboxLayout: older.layout } : {}),
    ...(server.locale === null && older.locale !== undefined && older.locale !== (older.browserLocale ?? 'es') ? { locale: older.locale } : {}),
  };
}

const migratedKey = (agentId: string): string => `${MIGRATED_STORAGE_KEY}.${agentId}`;

export function isMigrated(agentId: string, storage: LayoutStorage | null = browserStorage()): boolean {
  try {
    return storage?.getItem(migratedKey(agentId)) === '1';
  } catch {
    return false;
  }
}

export const markMigrated = (agentId: string, storage: LayoutStorage | null = browserStorage()): void => write(storage, migratedKey(agentId), '1');

/** The panel's language the browser asks for, when the panel has it (`navigator.languages`, in order). */
export function browserLocaleOf(languages: readonly string[]): 'es' | 'en' | undefined {
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0];
    if (base === 'es' || base === 'en') return base;
  }
  return undefined;
}
