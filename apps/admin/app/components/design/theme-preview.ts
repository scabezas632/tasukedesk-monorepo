import { onBeforeUnmount, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { useThemePreference } from '../../composables/useThemePreference';
import type { ThemePreferenceHandle } from '../../composables/useThemePreference';

export const PREVIEW_THEMES = ['light', 'dark'] as const;
export type PreviewTheme = (typeof PREVIEW_THEMES)[number];

/**
 * The theme on view in the component catalog (ADR-0097 §17). It sets `data-theme` on `<html>` while the page is open, only once a theme is picked. The preference leaves `<html>` alone meanwhile, so a
 * change of the system does not replace the preview, and when the page goes it applies the agent's theme as it is then: what the page found may be out of date, if the system or the preference
 * changed in the meantime.
 */
export function useThemePreview(preference: ThemePreferenceHandle = useThemePreference()): { readonly theme: Ref<PreviewTheme> } {
  const root = document.documentElement;
  const theme = ref<PreviewTheme>(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  const giveBack = preference.suspend();
  watch(theme, (picked) => root.setAttribute('data-theme', picked));
  onBeforeUnmount(giveBack);
  return { theme };
}
