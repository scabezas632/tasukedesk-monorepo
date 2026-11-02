import { useThemePreference } from '../composables/useThemePreference';

/**
 * ADR-0097 §3: the panel follows a change of the system while it is open, on every page, also those with no selector (the invitation, the setup, the catalog). So it is here and not in the selector.
 * The first theme was set by the script of the head (`utils/theme-preference.ts`).
 */
export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.onUnmount(useThemePreference().follow());
});
