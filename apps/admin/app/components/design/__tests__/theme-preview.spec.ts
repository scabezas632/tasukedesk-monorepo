// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, nextTick } from 'vue';
import type { Ref } from 'vue';
import { createThemePreference } from '../../../composables/useThemePreference';
import type { ThemePreferenceHandle } from '../../../composables/useThemePreference';
import { readStoredThemePreference, resolveTheme, THEME_STORAGE_KEY } from '../../../utils/theme-preference';
import { useThemePreview } from '../theme-preview';
import type { PreviewTheme } from '../theme-preview';

const root = document.documentElement;

/** The agent's theme as the panel keeps it: its own storage and system, and <html> for real. */
function panel(options: { stored?: string; systemDark?: boolean } = {}) {
  const values = new Map<string, string>(options.stored === undefined ? [] : [[THEME_STORAGE_KEY, options.stored]]);
  const listeners = new Set<() => void>();
  const media = {
    matches: options.systemDark ?? false,
    addEventListener: (_type: 'change', listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: 'change', listener: () => void) => void listeners.delete(listener),
  };
  const preference = createThemePreference({ storage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }, root, media });
  preference.follow();
  root.setAttribute('data-theme', resolveTheme(readStoredThemePreference({ getItem: (key) => values.get(key) ?? null, setItem: () => undefined }) ?? 'system', media.matches));
  return {
    preference,
    store: (value: string) => values.set(THEME_STORAGE_KEY, value),
    system: (dark: boolean): void => {
      media.matches = dark;
      for (const listener of listeners) listener();
    },
  };
}

function preview(preference: ThemePreferenceHandle) {
  let control: Ref<PreviewTheme> | undefined;
  const wrapper = mount(
    defineComponent({
      setup() {
        control = useThemePreview(preference).theme;
        return () => null;
      },
    }),
  );
  return {
    wrapper,
    pick: (value: PreviewTheme): void => {
      control!.value = value;
    },
    onView: (): PreviewTheme => control!.value,
  };
}

afterEach(() => {
  root.removeAttribute('data-theme');
});

describe('the theme preview of the catalog', () => {
  it('leaves the theme of the agent on view until a theme is picked', () => {
    const { preference } = panel({ stored: 'dark' });
    preview(preference);
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('sets the picked theme on <html> and gives the agent theirs back when the page goes', async () => {
    const { preference } = panel({ stored: 'light' });
    const { wrapper, pick } = preview(preference);
    pick('dark');
    await nextTick();
    expect(root.getAttribute('data-theme')).toBe('dark');
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('gives back a dark theme after a light preview', async () => {
    const { preference } = panel({ stored: 'dark' });
    const { wrapper, pick } = preview(preference);
    pick('light');
    await nextTick();
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('follows a change of the system before any pick, with the control in step', () => {
    const { preference, system } = panel({ systemDark: false });
    const { onView } = preview(preference);
    expect(onView()).toBe('light');
    system(true);
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(onView()).toBe('dark');
    system(false);
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(onView()).toBe('light');
  });

  it('stops following the system from the first pick, even of the theme already on view', async () => {
    const { preference, system } = panel({ systemDark: true });
    const { wrapper, pick, onView } = preview(preference);
    pick('dark');
    await nextTick();
    system(false);
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(onView()).toBe('dark');
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('keeps the picked theme on view while the system changes, then gives back the one the system has now', async () => {
    const { preference, system } = panel({ systemDark: false });
    const { wrapper, pick } = preview(preference);
    pick('light');
    await nextTick();
    system(true);
    expect(root.getAttribute('data-theme')).toBe('light');
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('dark');
    system(false);
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('gives back the preference of the moment when it changed in another tab meanwhile', async () => {
    const { preference, store } = panel({ stored: 'light' });
    const { wrapper, pick } = preview(preference);
    pick('light');
    await nextTick();
    store('dark');
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('gives back the preference of the moment on leaving with nothing picked', () => {
    const { preference, store } = panel({ stored: 'light' });
    const { wrapper } = preview(preference);
    store('dark');
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('never leaves <html> without a theme', () => {
    const { preference } = panel();
    preview(preference).wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('light');
  });
});
