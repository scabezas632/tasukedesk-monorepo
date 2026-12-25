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
    /** ADR-0170 §6. */
    exam: 'Examen',
    pathExam: 'Examen de la ruta',
    oneQuestion: '1 pregunta',
    manyQuestions: '{count} preguntas',
    examAbout: '{questions}. Se aprueba con el {mark} % de respuestas correctas.',
    takeExam: 'Hacer el examen',
    articlesAndExam: '{articles} y un examen',
    examLeft: 'Falta el examen',
    passed: 'Aprobado',
    passedOn: 'Aprobado el {date}.',
    examRequired: 'Este artículo ahora se completa con un examen. Vuelve a abrirlo para hacerlo.',
    examGone: 'Este examen ya no está disponible.',
    /** The title of its article or its path follows it. */
    examOf: 'Examen:',
    examNeeds: 'Respuestas correctas para aprobar: {needed} de {count}.',
    examAttempts: 'Intentos disponibles: {left} de {count} por día.',
    questionPlace: 'Pregunta {place} de {count}',
    several: 'Puede haber más de una respuesta correcta.',
    isTrue: 'Verdadero',
    isFalse: 'Falso',
    unanswered: 'Falta responder esta pregunta.',
    unansweredCount: 'Preguntas sin responder: {count}.',
    sendAnswers: 'Enviar respuestas',
    sendingAnswers: 'Enviando…',
    /** ADR-0170 §10: beside what sends the first attempt. */
    examNote: 'El equipo del producto y tu empresa pueden ver qué completaste y qué aprobaste. Solo el equipo ve cuántos intentos hiciste.',
    examPassed: 'Aprobaste el examen',
    examFailed: 'No alcanzaste el mínimo para aprobar',
    score: 'Respuestas correctas: {right} de {total}.',
    minimum: 'Mínimo para aprobar: {needed}.',
    toReview: 'Para repasar',
    /** The title of the article follows it. */
    reviewIn: 'Repasar en',
    reviewArticle: 'Repasar el artículo',
    tryAgain: 'Intentar de nuevo',
    noAttempts: 'Ya no te quedan intentos por ahora. Tendrás otro el {date}.',
    examAnswered: 'Este intento ya se había enviado. Este es su resultado.',
    examChanged: 'El examen cambió mientras lo respondías. No se envió ni se gastó un intento: revisa tus respuestas.',
    examNotSent: 'No se envió porque ya no te quedan intentos.',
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
    exam: 'Exam',
    pathExam: 'Exam of the path',
    oneQuestion: '1 question',
    manyQuestions: '{count} questions',
    examAbout: '{questions}. You pass with {mark}% correct answers.',
    takeExam: 'Take the exam',
    articlesAndExam: '{articles} and an exam',
    examLeft: 'Only the exam is left',
    passed: 'Passed',
    passedOn: 'Passed on {date}.',
    examRequired: 'This article is now completed with an exam. Open it again to take it.',
    examGone: 'This exam is no longer available.',
    examOf: 'Exam:',
    examNeeds: 'Correct answers to pass: {needed} of {count}.',
    examAttempts: 'Attempts available: {left} of {count} per day.',
    questionPlace: 'Question {place} of {count}',
    several: 'There may be more than one correct answer.',
    isTrue: 'True',
    isFalse: 'False',
    unanswered: 'This question has no answer yet.',
    unansweredCount: 'Questions without an answer: {count}.',
    sendAnswers: 'Send answers',
    sendingAnswers: 'Sending…',
    examNote: 'The product team and your company can see what you have completed and passed. Only the team can see how many attempts you made.',
    examPassed: 'You passed the exam',
    examFailed: 'You did not reach the minimum to pass',
    score: 'Correct answers: {right} of {total}.',
    minimum: 'Minimum to pass: {needed}.',
    toReview: 'To review',
    reviewIn: 'Review in',
    reviewArticle: 'Review the article',
    tryAgain: 'Try again',
    noAttempts: 'You have no attempts left for now. You will have another on {date}.',
    examAnswered: 'This attempt had already been sent. This is its result.',
    examChanged: 'The exam changed while you were answering it. Nothing was sent and no attempt was spent: check your answers.',
    examNotSent: 'It was not sent because you have no attempts left.',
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
