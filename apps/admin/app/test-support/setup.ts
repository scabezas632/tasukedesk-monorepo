import { ref } from 'vue';
import { createI18n } from 'vue-i18n';
import es from '../../i18n/locales/es.json';
import en from '../../i18n/locales/en.json';
import { FakeIntersectionObserver } from './intersection';

/**
 * Component specs run outside Nuxt, so the auto-imported `useI18n` is a global here: the real vue-i18n over the real catalogs (Spanish first, like the product),
 * which keeps the tests on the words the user reads. `setLocale('en')` switches it for the specs that check the second language.
 */
export const i18n = createI18n({ legacy: false, locale: 'es', fallbackLocale: 'es', messages: { es, en } });

export function setLocale(locale: 'es' | 'en'): void {
  i18n.global.locale.value = locale;
}

// The module of Nuxt adds the list of locales to the composable.
Object.defineProperty(i18n.global, 'locales', { value: ref([{ code: 'es', name: 'Español' }, { code: 'en', name: 'English' }]) });

(globalThis as Record<string, unknown>).useI18n = () => i18n.global;

(globalThis as Record<string, unknown>).IntersectionObserver = FakeIntersectionObserver;
