/**
 * What the public pages say by themselves (ADR-0163 §5), for their preview: the words of the API (`satisfaction-survey-page.copy.ts` and `field-request-page.copy.ts` in `apps/api`)
 * with a sample ticket. They are the customer's, in the language of the customer and not in the panel's, so they live here in both and not in the locales.
 */
export const PUBLIC_PAGE_SAMPLE = {
  es: {
    ticket: 'Ticket ABC-1042',
    ends: ['Muy mala', 'Muy buena'],
    reasons: '¿Qué podríamos mejorar? (opcional)',
    reasonList: ['Tardaron en responder', 'No resolvieron mi problema'],
    comment: 'Comentario (opcional)',
    submit: 'Enviar calificación',
    thanks: 'Gracias por tu respuesta',
    changeUntil: 'Puedes cambiarla hasta el 5 de enero a las 14:32.',
    change: 'Cambiar mi respuesta',
    closed: 'Esta encuesta ya no acepta respuestas',
    help: 'Puedes enviar lo que tengas ahora y volver con este mismo enlace por el resto. Tienes hasta el 5 de enero a las 14:32, o hasta que se resuelva tu ticket.',
    review: 'Revisa los campos marcados.',
    requiredTitle: 'Datos necesarios',
    invoice: 'Número de factura',
    missing: 'Completa este campo.',
    copy: 'Copia de la factura',
    files: 'Hasta 3 archivos, de 35 MB cada uno.',
    choose: 'Elegir archivos',
    send: 'Enviar',
    complete: 'Solicitud completa',
    completeText: 'Gracias, ya tenemos todos los datos. Ya puedes cerrar esta página.',
    receivedTitle: 'Lo que ya tenemos',
    mayStill: 'Todavía puedes corregir lo que enviaste y agregar archivos. Tienes hasta el 5 de enero a las 14:32, o hasta que se resuelva tu ticket.',
    received: 'Ya lo recibimos',
    replace: 'Reemplazar',
    add: 'Agregar archivos',
    moreFiles: 'Puedes agregar hasta 2 archivos más, de 35 MB cada uno.',
  },
  en: {
    ticket: 'Ticket ABC-1042',
    ends: ['Very bad', 'Very good'],
    reasons: 'What could we improve? (optional)',
    reasonList: ['It took too long to reply', 'My problem was not solved'],
    comment: 'Comment (optional)',
    submit: 'Submit rating',
    thanks: 'Thank you for your feedback',
    changeUntil: 'You can change it until January 5 at 2:32 PM.',
    change: 'Change my answer',
    closed: 'This survey no longer accepts responses',
    help: 'You can send what you have now and come back with this same link for the rest. You have until January 5 at 2:32 PM, or until your ticket is resolved.',
    review: 'Check the marked fields.',
    requiredTitle: 'What we need',
    invoice: 'Invoice number',
    missing: 'Fill in this field.',
    copy: 'Copy of the invoice',
    files: 'Up to 3 files, 35 MB each.',
    choose: 'Choose files',
    send: 'Send',
    complete: 'Request complete',
    completeText: 'Thank you, we have all the details. You can close this page now.',
    receivedTitle: 'What we already have',
    mayStill: 'You can still correct what you sent and add files. You have until January 5 at 2:32 PM, or until your ticket is resolved.',
    received: 'We received it',
    replace: 'Replace',
    add: 'Add files',
    moreFiles: 'You can add up to 2 more files, 35 MB each.',
  },
} as const;

/** The red of a problem and the green of the end: the page's own, whatever the brand (`PROBLEM` and `DONE` of `public-page.ts` in `apps/api`), and readable on each theme. */
export const PUBLIC_PAGE_SIGNALS = { light: { problem: '#b91c1c', done: '#15803d' }, dark: { problem: '#f87171', done: '#22a35a' } } as const;

/** The states each page can be previewed in, the first one the page a customer opens. */
export const PUBLIC_PAGE_STATES = { survey: ['open', 'low', 'done', 'closed'], form: ['open', 'errors', 'done'] } as const;
export type PublicPageKind = keyof typeof PUBLIC_PAGE_STATES;
export type PublicPageState = (typeof PUBLIC_PAGE_STATES)[PublicPageKind][number];
export const PUBLIC_PAGE_DEVICES = ['phone', 'computer'] as const;
export type PublicPageDevice = (typeof PUBLIC_PAGE_DEVICES)[number];
