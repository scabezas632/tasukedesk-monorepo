import { readonly, ref } from 'vue';
import type { Ref } from 'vue';
import { browserStorage } from '../utils/inbox-layout';
import { DEFAULT_THEME_PREFERENCE, readStoredThemePreference, resolveTheme, storeThemePreference, SYSTEM_DARK_QUERY, THEME_ATTRIBUTE } from '../utils/theme-preference';
import type { ResolvedTheme, ThemePreference, ThemeStorage } from '../utils/theme-preference';

/** The system's answer to `prefers-color-scheme: dark`, kept up to date: a `MediaQueryList`. */
export interface SystemTheme {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

/** What the preference touches in the browser. */
export interface ThemeEnvironment {
  readonly storage: ThemeStorage | null;
  readonly root: { setAttribute(name: string, value: string): void };
  readonly media: SystemTheme | null;
}

export interface ThemePreferenceHandle {
  readonly preference: Readonly<Ref<ThemePreference>>;
  /** The agent's theme as last applied: it holds still while the preference is suspended. */
  readonly theme: Readonly<Ref<ResolvedTheme>>;
  /** Keeps the agent's choice and applies it. */
  readonly choose: (preference: ThemePreference) => void;
  /** Follows the system while the preference is system, starting from where it is now. Returns what removes the listener. */
  readonly follow: () => () => void;
  /** Hands `<html>` to something else (the catalog's preview) until the function it returns gives the agent's theme back, as it is by then. */
  readonly suspend: () => () => void;
}

export function createThemePreference(environment: ThemeEnvironment): ThemePreferenceHandle {
  const { storage, root, media } = environment;
  const preference = ref<ThemePreference>(readStoredThemePreference(storage) ?? DEFAULT_THEME_PREFERENCE);
  const theme = ref<ResolvedTheme>(resolveTheme(preference.value, media?.matches ?? false));
  let suspended = false;
  let unsaved = false; // the storage refused the choice in memory, so whatever it holds is older

  const apply = (): void => {
    if (suspended) return;
    theme.value = resolveTheme(preference.value, media?.matches ?? false);
    root.setAttribute(THEME_ATTRIBUTE, theme.value);
  };
  const onSystemChange = (): void => {
    if (preference.value === 'system') apply();
  };

  return {
    preference: readonly(preference),
    theme: readonly(theme),
    choose(next) {
      preference.value = next;
      unsaved = !storeThemePreference(next, storage);
      apply();
    },
    follow() {
      media?.addEventListener('change', onSystemChange);
      apply(); // the system may have changed since the script of the head read it
      return () => media?.removeEventListener('change', onSystemChange);
    },
    suspend() {
      suspended = true;
      return () => {
        suspended = false;
        if (!unsaved) preference.value = readStoredThemePreference(storage) ?? preference.value; // another tab may have changed it; a choice the storage refused stays for this visit
        apply();
      };
    },
  };
}

function systemTheme(): SystemTheme | null {
  try {
    return globalThis.matchMedia(SYSTEM_DARK_QUERY);
  } catch {
    return null;
  }
}

let shared: ThemePreferenceHandle | undefined;

/** The panel's one preference (ADR-0097 §3-§6): the selectors read and change it, and `plugins/theme.client.ts` keeps it following the system on every page. The panel has no SSR, so a module can hold it. */
export function useThemePreference(): ThemePreferenceHandle {
  shared ??= createThemePreference({ storage: browserStorage(), root: document.documentElement, media: systemTheme() });
  return shared;
}
