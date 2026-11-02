import { computed, onBeforeUnmount, ref } from 'vue';
import type { Ref } from 'vue';
import { useThemePreference } from '../../composables/useThemePreference';
import type { ThemePreferenceHandle } from '../../composables/useThemePreference';
import { THEME_ATTRIBUTE } from '../../utils/theme-preference';

export const PREVIEW_THEMES = ['light', 'dark'] as const;
export type PreviewTheme = (typeof PREVIEW_THEMES)[number];

/**
 * The theme on view in the component catalog (ADR-0097 §17). Until a theme is picked it is the agent's, following the system like any other page. The first pick suspends the preference, even a pick of
 * the theme already on view, so a change of the system does not replace the preview. When the page goes the preference applies the agent's theme as it is then: what the page found may be out of date,
 * if the system or the preference changed in the meantime.
 */
export function useThemePreview(preference: ThemePreferenceHandle = useThemePreference()): { readonly theme: Ref<PreviewTheme> } {
  const picked = ref<PreviewTheme>();
  let giveBack: (() => void) | undefined;
  const theme = computed<PreviewTheme>({
    get: () => picked.value ?? preference.theme.value,
    set(next) {
      giveBack ??= preference.suspend();
      picked.value = next;
      document.documentElement.setAttribute(THEME_ATTRIBUTE, next);
    },
  });
  onBeforeUnmount(() => (giveBack ?? preference.suspend())()); // also with nothing picked: another tab may have changed the preference
  return { theme };
}
