import type { Locale } from '../i18n/messages.js';

const TAGS: Record<Locale, string> = { es: 'es-ES', en: 'en-US' };

/** «3 lecturas, 1 video y un examen»: what there is, one after the other, as a sentence says it. */
export const listOf = (items: readonly string[], locale: Locale): string => new Intl.ListFormat(TAGS[locale], { type: 'conjunction' }).format(items);
