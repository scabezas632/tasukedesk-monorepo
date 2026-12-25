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
    /** How many a search found, or a path has. */
    oneArticle: '1 artículo',
    manyArticles: '{count} artículos',
    noneTitle: 'No encontramos artículos',
    noneText: 'Prueba con otras palabras.',
    emptyTitle: 'Todavía no hay artículos',
    emptyText: 'Cuando publiquemos alguno, lo encontrarás aquí.',
    /** The section of the articles whose topics are all archived. */
    other: 'Otros artículos',
    all: 'Ver los {count} artículos',
    back: 'Volver a la academia',
    backToResults: 'Volver a los resultados',
    backTo: 'Volver a {place}',
    sectionGone: 'Este tema ya no está disponible.',
    paths: 'Rutas',
    allPaths: 'Ver las {count} rutas',
    pathProgress: '{done} de {count} artículos',
    pathFinished: 'Completada el {date}',
    pathStart: 'Empezar',
    pathContinue: 'Continuar',
    pathDone: 'Completaste la ruta «{path}».',
    pathGone: 'Esta ruta ya no está disponible.',
    /** The title of the article follows it. */
    next: 'Siguiente:',
    complete: 'Marcar como leído',
    /** ADR-0170 §10: said before the first thing is kept, so it is there every time there is something to complete. */
    completeNote: 'El equipo del producto y tu empresa pueden ver qué completaste.',
    completed: 'Completado',
    completedOn: 'Completado el {date}.',
    updated: 'Actualizado desde que lo leíste',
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
    oneArticle: '1 article',
    manyArticles: '{count} articles',
    noneTitle: 'We found no articles',
    noneText: 'Try other words.',
    emptyTitle: 'There are no articles yet',
    emptyText: 'When we publish one, you will find it here.',
    other: 'Other articles',
    all: 'See all {count} articles',
    back: 'Back to the academy',
    backToResults: 'Back to the results',
    backTo: 'Back to {place}',
    sectionGone: 'This topic is no longer available.',
    paths: 'Learning paths',
    allPaths: 'See all {count} paths',
    pathProgress: '{done} of {count} articles',
    pathFinished: 'Completed on {date}',
    pathStart: 'Start',
    pathContinue: 'Continue',
    pathDone: 'You have completed the path “{path}”.',
    pathGone: 'This path is no longer available.',
    next: 'Next:',
    complete: 'Mark as read',
    completeNote: 'The product team and your company can see what you have completed.',
    completed: 'Completed',
    completedOn: 'Completed on {date}.',
    updated: 'Updated since you read it',
    question: 'Was this helpful?',
    yes: 'Yes',
    no: 'No',
    thanks: 'Thank you for your answer.',
  },
};

const catalogs: Record<Locale, object> = { es: academyEs, en: academyEn };

/** A key of this catalog, such as `academy.search`. */
export type AcademyMessageKey = Leaves<typeof academyEs>;

/** What the academy can say: its own keys and the shared ones. */
export type AcademyKey = MessageKey | AcademyMessageKey;

const isOwn = (key: AcademyKey): key is AcademyMessageKey => key.startsWith('academy.');

/** `translate` for the academy. */
export const translateAcademy = (locale: Locale, key: AcademyKey, params?: Readonly<Record<string, string>>): string =>
  isOwn(key) ? textOf(catalogs[locale], key, params) : translate(locale, key, params);
