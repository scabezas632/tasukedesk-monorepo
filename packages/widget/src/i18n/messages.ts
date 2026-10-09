// UI copy of the widget, Spanish first (the default language) and English. Every visible string comes from here through
// `translate`; a component never writes copy of its own. Errors are chosen by the Problem Details `code` (errors-and-results).

export const es = {
  common: {
    close: 'Cerrar',
    retry: 'Reintentar',
    loading: 'Cargando…',
  },
  launcher: {
    open: 'Abrir soporte',
    close: 'Cerrar soporte',
    title: 'Soporte',
    back: 'Mis consultas',
  },
  myTickets: {
    title: 'Mis consultas',
    newTicket: 'Nueva consulta',
    listLabel: 'Tus consultas, de la más reciente a la más antigua',
    openedOn: 'Abierta el {date}',
    untitled: 'Consulta del {date}',
    followUp: 'Sigue una consulta cerrada',
    split: 'Separada de otra consulta',
    open: 'Abrir la consulta {number}',
    loadMore: 'Ver consultas anteriores',
    loadingMore: 'Cargando consultas anteriores…',
    emptyTitle: 'Todavía no tienes consultas',
    emptyText: 'Cuando nos escribas, tus consultas y nuestras respuestas aparecerán aquí.',
  },
  thread: {
    you: 'Tú',
    support: 'Soporte',
    openedOn: 'Abierta el {date}',
    letters: 'Conversación',
    noLetters: 'Esta consulta todavía no tiene mensajes.',
    replyLabel: 'Tu respuesta',
    replyHint: 'Soporte la verá en esta consulta.',
    send: 'Enviar respuesta',
    sending: 'Enviando…',
    sent: 'Enviamos tu respuesta.',
    followUp: 'Esa consulta estaba cerrada, así que tu respuesta abrió la consulta {number}. Seguimos aquí.',
    emptyReply: 'Escribe tu respuesta antes de enviarla.',
  },
  newTicket: {
    title: 'Nueva consulta',
    subject: 'Asunto',
    optional: '(opcional)',
    subjectHint: 'Una línea que resuma tu consulta.',
    message: 'Mensaje',
    messageHint: 'Cuéntanos qué pasó y qué esperabas que pasara.',
    submit: 'Enviar consulta',
    submitting: 'Enviando…',
    hint: 'Verás la respuesta en Mis consultas.',
    created: 'Enviamos tu consulta {number}.',
    emptyMessage: 'Escribe tu mensaje antes de enviar la consulta.',
    invalidSubject: 'Revisa el asunto: una sola línea de hasta 200 caracteres.',
    invalidMessage: 'Revisa el mensaje: puede tener hasta 20 000 caracteres.',
  },
  errors: {
    title: 'No pudimos completar esto',
    CONFIG: 'El soporte de esta página no está configurado. Avísale a quien administra el sitio.',
    CUSTOMER_AUTHENTICATION_FAILED: 'No pudimos confirmar tu sesión. Vuelve a ingresar al sitio e inténtalo otra vez.',
    CUSTOMER_IDENTITY_UNAVAILABLE: 'No pudimos confirmar tu sesión en este momento. Inténtalo en unos minutos.',
    TICKET_NOT_FOUND: 'No encontramos esta consulta. Puede que el enlace sea de otra cuenta.',
    CONVERSATION_CLOSED: 'Esta conversación ya no recibe mensajes. Tu texto sigue aquí: puedes enviarlo en una consulta nueva.',
    PRODUCT_NOT_ACCEPTING_TICKETS: 'Por ahora no recibimos consultas nuevas por aquí.',
    VALIDATION_FAILED: 'Revisa lo que escribiste e inténtalo otra vez.',
    RATE_LIMITED: 'Enviaste muchas solicitudes seguidas. Espera un momento e inténtalo otra vez.',
    NETWORK: 'No pudimos conectarnos. Revisa tu conexión e inténtalo otra vez.',
    UNKNOWN: 'Algo salió mal de nuestro lado. Inténtalo otra vez en un momento.',
  },
} as const;

type Catalog<T> = { readonly [K in keyof T]: T[K] extends string ? string : Catalog<T[K]> };

export const en: Catalog<typeof es> = {
  common: {
    close: 'Close',
    retry: 'Try again',
    loading: 'Loading…',
  },
  launcher: {
    open: 'Open support',
    close: 'Close support',
    title: 'Support',
    back: 'My requests',
  },
  myTickets: {
    title: 'My requests',
    newTicket: 'New request',
    listLabel: 'Your requests, newest first',
    openedOn: 'Opened on {date}',
    untitled: 'Request of {date}',
    followUp: 'Follows a closed request',
    split: 'Split from another request',
    open: 'Open request {number}',
    loadMore: 'Show earlier requests',
    loadingMore: 'Loading earlier requests…',
    emptyTitle: 'You have no requests yet',
    emptyText: 'When you write to us, your requests and our replies will appear here.',
  },
  thread: {
    you: 'You',
    support: 'Support',
    openedOn: 'Opened on {date}',
    letters: 'Conversation',
    noLetters: 'This request has no messages yet.',
    replyLabel: 'Your reply',
    replyHint: 'Support will see it in this request.',
    send: 'Send reply',
    sending: 'Sending…',
    sent: 'We sent your reply.',
    followUp: 'That request was closed, so your reply opened request {number}. We continue here.',
    emptyReply: 'Write your reply before sending it.',
  },
  newTicket: {
    title: 'New request',
    subject: 'Subject',
    optional: '(optional)',
    subjectHint: 'One line that sums up your request.',
    message: 'Message',
    messageHint: 'Tell us what happened and what you expected to happen.',
    submit: 'Send request',
    submitting: 'Sending…',
    hint: 'You will see the reply in My requests.',
    created: 'We sent your request {number}.',
    emptyMessage: 'Write your message before sending the request.',
    invalidSubject: 'Check the subject: a single line of up to 200 characters.',
    invalidMessage: 'Check the message: it can have up to 20,000 characters.',
  },
  errors: {
    title: 'We could not complete this',
    CONFIG: 'Support is not set up on this page. Please tell whoever runs the site.',
    CUSTOMER_AUTHENTICATION_FAILED: 'We could not confirm your session. Sign in to the site again and retry.',
    CUSTOMER_IDENTITY_UNAVAILABLE: 'We cannot confirm your session right now. Try again in a few minutes.',
    TICKET_NOT_FOUND: 'We could not find this request. The link may belong to another account.',
    CONVERSATION_CLOSED: 'This conversation no longer takes messages. Your text is still here: you can send it as a new request.',
    PRODUCT_NOT_ACCEPTING_TICKETS: 'We are not taking new requests here for now.',
    VALIDATION_FAILED: 'Check what you wrote and try again.',
    RATE_LIMITED: 'You sent many requests in a row. Wait a moment and try again.',
    NETWORK: 'We could not connect. Check your connection and try again.',
    UNKNOWN: 'Something went wrong on our side. Try again in a moment.',
  },
};

export type Locale = 'es' | 'en';

type Leaves<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** A dotted key of the catalog, such as `thread.you`. */
export type MessageKey = Leaves<typeof es>;
