import type { Leaves, Locale, MessageKey } from './messages.js';
import { textOf, translate } from './translate.js';

// UI copy of `<tasuke-academy>` alone (ADR-0170 §8), Spanish first. It is a catalog of its own so that the widget's file, which every page of a product loads, does not
// carry it. What both show (the words of an article, the errors) stays in `messages.ts`.

export const academyEs = {
  academy: {
    /** The heading while the product gives its academy no name. */
    title: 'Academia',
    /** ADR-0170 §10: said over the lists and over each article. */
    note: 'El equipo de soporte puede ver qué artículos abres y si te sirvieron.',
    search: 'Buscar en la academia',
    searching: 'Buscando…',
    foundOne: '1 artículo',
    foundMany: '{count} artículos',
    noneTitle: 'No encontramos artículos',
    noneText: 'Prueba con otras palabras.',
    emptyTitle: 'Todavía no hay artículos',
    emptyText: 'Cuando publiquemos alguno, lo encontrarás aquí.',
    /** The section of the articles whose topics are all archived. */
    other: 'Otros artículos',
    all: 'Ver los {count} artículos',
    back: 'Volver a la academia',
    backToResults: 'Volver a los resultados',
    backToSection: 'Volver a {section}',
    sectionGone: 'Este tema ya no está disponible.',
    question: '¿Te sirvió?',
    yes: 'Sí',
    no: 'No',
    thanks: 'Gracias por tu respuesta.',
  },
};

export const academyEn: typeof academyEs = {
  academy: {
    title: 'Academy',
    note: 'The support team can see which articles you open and whether they were of use.',
    search: 'Search the academy',
    searching: 'Searching…',
    foundOne: '1 article',
    foundMany: '{count} articles',
    noneTitle: 'We found no articles',
    noneText: 'Try other words.',
    emptyTitle: 'There are no articles yet',
    emptyText: 'When we publish one, you will find it here.',
    other: 'Other articles',
    all: 'See all {count} articles',
    back: 'Back to the academy',
    backToResults: 'Back to the results',
    backToSection: 'Back to {section}',
    sectionGone: 'This topic is no longer available.',
    question: 'Was this helpful?',
    yes: 'Yes',
    no: 'No',
    thanks: 'Thank you for your answer.',
  },
};

const catalogs: Record<Locale, object> = { es: academyEs, en: academyEn };

/** A key of this catalog, such as `academy.search`. */
export type AcademyMessageKey = Leaves<typeof academyEs>;

const isOwn = (key: MessageKey | AcademyMessageKey): key is AcademyMessageKey => key.startsWith('academy.');

/** `translate` for the academy: its own keys and the shared ones. */
export const translateAcademy = (locale: Locale, key: MessageKey | AcademyMessageKey, params?: Readonly<Record<string, string>>): string =>
  isOwn(key) ? textOf(catalogs[locale], key, params) : translate(locale, key, params);
