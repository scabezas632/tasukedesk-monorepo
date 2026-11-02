import { browserStorage } from './inbox-layout';

/** ADR-0097 §3: each agent picks Sistema, Claro or Oscuro; Sistema is the default and follows `prefers-color-scheme`. */
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
/** What `data-theme` on `<html>` holds: always a resolved value, so tokens.css has one dark block and no media query. */
export type ResolvedTheme = 'light' | 'dark';

export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system';
export const THEME_STORAGE_KEY = 'tasuke.theme';
export const THEME_ATTRIBUTE = 'data-theme';
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

/** What the preference is kept in: `localStorage`, or a stand-in in the tests. */
export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const isThemePreference = (value: unknown): value is ThemePreference => typeof value === 'string' && (THEME_PREFERENCES as readonly string[]).includes(value);

/** The agent's choice in this browser; nothing when there is none, it is not a preference, or the storage cannot be read. */
export function readStoredThemePreference(storage: ThemeStorage | null = browserStorage()): ThemePreference | undefined {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keeps the agent's choice in this browser, and says whether it did. A storage that refuses it is not an error: the choice lasts for this visit, and the next one opens on what the storage holds
 * (system, unless an older choice is still there).
 */
export function storeThemePreference(preference: ThemePreference, storage: ThemeStorage | null = browserStorage()): boolean {
  if (storage === null) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, preference);
    return true;
  } catch {
    return false; // ADR-0097 §5: the panel still works, on what the agent picked until they leave.
  }
}

export const resolveTheme = (preference: ThemePreference, systemDark: boolean): ResolvedTheme => {
  if (preference === 'system') return systemDark ? 'dark' : 'light';
  return preference;
};

const js = (value: string): string => JSON.stringify(value);

/**
 * ADR-0097 §6: the script `nuxt.config.ts` puts in the head, which sets the theme before the first paint (the panel has no SSR, so nothing else can). It is plain, old JavaScript and it never throws:
 * a refused storage or a missing `matchMedia` only leave their variable undefined. It is written from the constants above, and theme-preference.spec.ts runs it against `resolveTheme` and
 * `readStoredThemePreference` for every stored value, so it cannot drift from the running panel. If the panel adopts a Content Security Policy, it has to allow this script (by its hash, for example).
 */
export const themeHeadScript = `(function(){var p,d;try{p=localStorage.getItem(${js(THEME_STORAGE_KEY)})}catch(e){}try{d=matchMedia(${js(SYSTEM_DARK_QUERY)}).matches}catch(e){}document.documentElement.setAttribute(${js(THEME_ATTRIBUTE)},p===${js('light')}||p===${js('dark')}?p:d?${js('dark')}:${js('light')})})()`;
