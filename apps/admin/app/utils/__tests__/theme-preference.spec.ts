import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME_PREFERENCE, readStoredThemePreference, resolveTheme, storeThemePreference, THEME_PREFERENCES, THEME_STORAGE_KEY, themeHeadScript } from '../theme-preference';

/** A storage that keeps what it is given, or one that throws on every access, like a browser with site data blocked. */
const memory = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
};
const blocked = {
  getItem: (): string | null => {
    throw new Error('SecurityError');
  },
  setItem: (): void => {
    throw new Error('QuotaExceededError');
  },
};

// ADR-0097 §3, §5: Sistema, Claro or Oscuro, kept in this browser; Sistema unless a valid choice can be read.
describe('the theme preference', () => {
  it('offers system, light and dark, and starts on system', () => {
    expect(THEME_PREFERENCES).toEqual(['system', 'light', 'dark']);
    expect(DEFAULT_THEME_PREFERENCE).toBe('system');
    expect(THEME_STORAGE_KEY).toBe('tasuke.theme');
  });

  it.each(THEME_PREFERENCES)('reads %s back from where it was kept', (preference) => {
    const storage = memory();
    storeThemePreference(preference, storage);
    expect(storage.values.get(THEME_STORAGE_KEY)).toBe(preference);
    expect(readStoredThemePreference(storage)).toBe(preference);
  });

  it('reads nothing when there is no choice, an unknown value, or no storage', () => {
    expect(readStoredThemePreference(memory())).toBeUndefined();
    expect(readStoredThemePreference(memory({ [THEME_STORAGE_KEY]: 'sepia' }))).toBeUndefined();
    expect(readStoredThemePreference(null)).toBeUndefined();
  });

  it('takes a storage that refuses as no choice, and never throws', () => {
    expect(readStoredThemePreference(blocked)).toBeUndefined();
    expect(() => storeThemePreference('dark', blocked)).not.toThrow();
    expect(() => storeThemePreference('dark', null)).not.toThrow();
  });

  it('says whether the choice was kept', () => {
    expect(storeThemePreference('dark', memory())).toBe(true);
    expect(storeThemePreference('dark', blocked)).toBe(false);
    expect(storeThemePreference('dark', null)).toBe(false);
  });

  it('resolves to a theme: a choice is itself, and system follows the system', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

// ADR-0097 §6: what runs before the first paint. It is built from the same constants, and these runs compare it with the code of the running panel, so the two cannot drift.
describe('the script of the head', () => {
  interface World {
    readonly localStorage?: unknown;
    readonly matchMedia?: unknown;
  }

  const run = (world: PropertyDescriptorMap): string | undefined => {
    const attributes = new Map<string, string>();
    const sandbox = Object.defineProperties({ document: { documentElement: { setAttribute: (name: string, value: string) => void attributes.set(name, value) } } } as World, world);
    runInNewContext(themeHeadScript, sandbox);
    return attributes.get('data-theme');
  };
  const systemDark = (matches: boolean) => ({ value: (query: string) => ({ matches: query === '(prefers-color-scheme: dark)' && matches }) });

  describe.each([[true], [false]])('with the system dark: %s', (dark) => {
    it.each([[null], ['system'], ['light'], ['dark'], ['sepia'], ['']])('resolves the stored value %j as the running panel does', (stored) => {
      const storage = memory(stored === null ? {} : { [THEME_STORAGE_KEY]: stored });
      expect(run({ localStorage: { value: storage }, matchMedia: systemDark(dark) })).toBe(resolveTheme(readStoredThemePreference(storage) ?? DEFAULT_THEME_PREFERENCE, dark));
    });

    it('uses the system when reading the storage throws', () => {
      const expected = dark ? 'dark' : 'light';
      expect(run({ localStorage: { get: () => { throw new Error('SecurityError'); } }, matchMedia: systemDark(dark) })).toBe(expected);
      expect(run({ localStorage: { value: blocked }, matchMedia: systemDark(dark) })).toBe(expected);
      expect(run({ localStorage: { value: null }, matchMedia: systemDark(dark) })).toBe(expected);
      expect(run({ matchMedia: systemDark(dark) })).toBe(expected);
    });
  });

  it('is light, without throwing, in a browser that cannot answer about the system', () => {
    expect(run({ localStorage: { value: memory() } })).toBe('light');
    expect(run({ localStorage: { value: memory() }, matchMedia: { value: () => { throw new Error('nope'); } } })).toBe('light');
  });

  it('keeps a choice even when the system cannot be asked', () => {
    expect(run({ localStorage: { value: memory({ [THEME_STORAGE_KEY]: 'dark' }) } })).toBe('dark');
  });

  it('never writes system on <html>', () => {
    expect(run({ localStorage: { value: memory({ [THEME_STORAGE_KEY]: 'system' }) }, matchMedia: systemDark(false) })).toBe('light');
  });

  it('holds no character that could close the script tag', () => {
    expect(themeHeadScript).not.toMatch(/[<>&]/);
  });
});
