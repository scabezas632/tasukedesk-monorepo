import { describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY } from '../../utils/theme-preference';
import { createThemePreference } from '../useThemePreference';

/** A browser in a box: a storage, the attribute of <html>, and a system whose theme the test can change. */
function browser(options: { stored?: string; systemDark?: boolean; storage?: 'ok' | 'refused' | 'full'; media?: boolean } = {}) {
  const values = new Map<string, string>(options.stored === undefined ? [] : [[THEME_STORAGE_KEY, options.stored]]);
  const listeners = new Set<() => void>();
  const media = {
    matches: options.systemDark ?? false,
    addEventListener: vi.fn((_type: 'change', listener: () => void) => void listeners.add(listener)),
    removeEventListener: vi.fn((_type: 'change', listener: () => void) => void listeners.delete(listener)),
  };
  const attributes = new Map<string, string>();
  const refuse = (): never => {
    throw new Error('SecurityError');
  };
  let full = options.storage === 'full';
  return {
    values,
    listeners,
    media,
    theme: () => attributes.get('data-theme'),
    makeRoom(): void {
      full = false;
    },
    system(dark: boolean): void {
      media.matches = dark;
      for (const listener of listeners) listener();
    },
    environment: {
      storage:
        options.storage === 'refused'
          ? { getItem: refuse, setItem: refuse }
          : { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => (full ? refuse() : void values.set(key, value)) },
      root: { setAttribute: (name: string, value: string) => void attributes.set(name, value) },
      media: options.media === false ? null : media,
    },
  };
}

describe('the theme preference of the panel', () => {
  it('starts from what is stored, and on system without it', () => {
    expect(createThemePreference(browser({ stored: 'dark' }).environment).preference.value).toBe('dark');
    expect(createThemePreference(browser().environment).preference.value).toBe('system');
    expect(createThemePreference(browser({ stored: 'sepia' }).environment).preference.value).toBe('system');
    expect(createThemePreference(browser({ stored: 'dark', storage: 'refused' }).environment).preference.value).toBe('system');
  });

  it('changing it keeps the choice and applies a resolved theme, never system', () => {
    const box = browser({ systemDark: true });
    const { preference, choose } = createThemePreference(box.environment);
    choose('light');
    expect(preference.value).toBe('light');
    expect(box.values.get(THEME_STORAGE_KEY)).toBe('light');
    expect(box.theme()).toBe('light');
    choose('system');
    expect(box.values.get(THEME_STORAGE_KEY)).toBe('system');
    expect(box.theme()).toBe('dark');
  });

  it('still changes the theme of this visit when the storage refuses', () => {
    const box = browser({ storage: 'refused' });
    const { preference, choose } = createThemePreference(box.environment);
    expect(() => choose('dark')).not.toThrow();
    expect(preference.value).toBe('dark');
    expect(box.theme()).toBe('dark');
  });

  it('says which theme is on view, as it changes', () => {
    const box = browser({ stored: 'dark' });
    const { theme, choose, follow } = createThemePreference(box.environment);
    expect(theme.value).toBe('dark');
    follow();
    choose('system');
    expect(theme.value).toBe('light');
    box.system(true);
    expect(theme.value).toBe('dark');
  });

  it('is light on system when the browser cannot answer about the system', () => {
    const box = browser({ media: false });
    const { choose, follow } = createThemePreference(box.environment);
    expect(() => follow()()).not.toThrow();
    choose('system');
    expect(box.theme()).toBe('light');
  });

  describe('following the system', () => {
    it('repaints on a change while on system', () => {
      const box = browser();
      createThemePreference(box.environment).follow();
      box.system(true);
      expect(box.theme()).toBe('dark');
      box.system(false);
      expect(box.theme()).toBe('light');
    });

    it('catches a change the system made before it started listening, after the script of the head ran', () => {
      const box = browser({ systemDark: true });
      createThemePreference(box.environment).follow();
      expect(box.theme()).toBe('dark');
    });

    it('leaves a fixed choice alone, and resumes when the agent returns to system', () => {
      const box = browser({ stored: 'light' });
      const { choose, follow } = createThemePreference(box.environment);
      follow();
      expect(box.theme()).toBe('light');
      box.system(true);
      expect(box.theme()).toBe('light');
      choose('system');
      expect(box.theme()).toBe('dark');
      box.system(false);
      expect(box.theme()).toBe('light');
    });

    it('keeps a choice the storage refused when the system changes', () => {
      const box = browser({ storage: 'refused' });
      const { choose, follow } = createThemePreference(box.environment);
      follow();
      choose('dark');
      box.system(false);
      expect(box.theme()).toBe('dark');
    });

    it('removes the listener it added on cleanup', () => {
      const box = browser();
      const stop = createThemePreference(box.environment).follow();
      expect(box.listeners.size).toBe(1);
      stop();
      expect(box.listeners.size).toBe(0);
      box.system(true);
      expect(box.theme()).toBe('light');
    });
  });

  describe('suspended, while something else holds <html>', () => {
    it('leaves the attribute alone on a change of the system or of the preference', () => {
      const box = browser();
      const { choose, follow, suspend } = createThemePreference(box.environment);
      follow();
      suspend();
      box.system(true);
      choose('dark');
      box.system(false);
      expect(box.theme()).toBe('light');
    });

    it('gives back the theme of the moment on resuming: the system changed meanwhile', () => {
      const box = browser();
      const { follow, suspend } = createThemePreference(box.environment);
      follow();
      const resume = suspend();
      box.system(true);
      resume();
      expect(box.theme()).toBe('dark');
      box.system(false);
      expect(box.theme()).toBe('light');
    });

    it('gives back the theme of the moment on resuming: another tab stored a new preference', () => {
      const box = browser({ stored: 'light', systemDark: true });
      const { preference, suspend } = createThemePreference(box.environment);
      const resume = suspend();
      box.values.set(THEME_STORAGE_KEY, 'dark');
      resume();
      expect(preference.value).toBe('dark');
      expect(box.theme()).toBe('dark');
    });

    it('keeps a choice of this visit on resuming when the storage holds none', () => {
      const box = browser({ storage: 'refused' });
      const { choose, suspend } = createThemePreference(box.environment);
      const resume = suspend();
      choose('dark');
      resume();
      expect(box.theme()).toBe('dark');
    });

    it('keeps a choice a full storage refused on resuming, over the older value it still holds', () => {
      const box = browser({ stored: 'light', storage: 'full' });
      const { preference, choose, suspend } = createThemePreference(box.environment);
      choose('dark');
      suspend()();
      expect(box.values.get(THEME_STORAGE_KEY)).toBe('light');
      expect(preference.value).toBe('dark');
      expect(box.theme()).toBe('dark');
    });

    it('picks up another tab again once a later choice was saved', () => {
      const box = browser({ stored: 'light', storage: 'full' });
      const { preference, choose, suspend } = createThemePreference(box.environment);
      choose('dark');
      box.makeRoom();
      choose('dark');
      box.values.set(THEME_STORAGE_KEY, 'light');
      suspend()();
      expect(preference.value).toBe('light');
      expect(box.theme()).toBe('light');
    });

    it('picks up another tab on resuming when the choice in memory was saved', () => {
      const box = browser({ systemDark: false });
      const { preference, choose, suspend } = createThemePreference(box.environment);
      choose('light');
      const resume = suspend();
      box.values.set(THEME_STORAGE_KEY, 'dark');
      resume();
      expect(preference.value).toBe('dark');
      expect(box.theme()).toBe('dark');
    });
  });
});
