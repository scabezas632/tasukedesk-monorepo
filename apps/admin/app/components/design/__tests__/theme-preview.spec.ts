// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, nextTick } from 'vue';
import { useThemePreview } from '../theme-preview';
import type { PreviewTheme } from '../theme-preview';

const root = document.documentElement;

function preview() {
  let pick: (theme: PreviewTheme) => void = () => undefined;
  const wrapper = mount(
    defineComponent({
      setup() {
        const { theme } = useThemePreview();
        pick = (value) => {
          theme.value = value;
        };
        return () => null;
      },
    }),
  );
  return { wrapper, pick };
}

afterEach(() => {
  root.removeAttribute('data-theme');
});

describe('the theme preview of the catalog', () => {
  it('leaves the page alone until a theme is picked', () => {
    preview();
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it('sets the picked theme on <html> and removes it when the page goes', async () => {
    const { wrapper, pick } = preview();
    pick('dark');
    await nextTick();
    expect(root.getAttribute('data-theme')).toBe('dark');
    pick('light');
    await nextTick();
    expect(root.getAttribute('data-theme')).toBe('light');
    wrapper.unmount();
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it('puts back a theme the panel had already set when the page goes', async () => {
    root.setAttribute('data-theme', 'dark');
    const { wrapper, pick } = preview();
    pick('light');
    await nextTick();
    wrapper.unmount();
    expect(root.getAttribute('data-theme')).toBe('dark');
  });
});
