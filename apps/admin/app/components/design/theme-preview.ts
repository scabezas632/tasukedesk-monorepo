import { onBeforeUnmount, ref, watch } from 'vue';
import type { Ref } from 'vue';

export const PREVIEW_THEMES = ['light', 'dark'] as const;
export type PreviewTheme = (typeof PREVIEW_THEMES)[number];

/**
 * The theme on view in the component catalog (ADR-0097 §17). It sets `data-theme` on `<html>` while the page is open, only once a theme is picked, and puts back what it found when the page goes,
 * so that the preview never outlives the catalog.
 */
export function useThemePreview(): { readonly theme: Ref<PreviewTheme> } {
  const root = document.documentElement;
  const found = root.getAttribute('data-theme');
  const theme = ref<PreviewTheme>(found === 'dark' ? 'dark' : 'light');
  watch(theme, (picked) => root.setAttribute('data-theme', picked));
  onBeforeUnmount(() => {
    if (found === null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', found);
  });
  return { theme };
}
