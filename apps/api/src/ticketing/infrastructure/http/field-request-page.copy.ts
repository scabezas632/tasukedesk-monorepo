import { FileCategory } from '../../../shared/kernel/file-category.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import type { FieldAnswerProblem } from '../../application/field-request-answers.js';
import type { FieldRequestScriptSettings } from './field-request-page.script.js';

/**
 * The words of the page of a request that say what the system does (ADR-0145 §6), for a customer: no jargon, and what to do next to each problem. The title, the intro and
 * the footer are the product's (ADR-0163 §5).
 */
export interface FieldRequestPageCopy {
  /** The title once nothing is left to complete. */
  readonly completeTitle: string;
  readonly ticket: (number: string) => string;
  /** Until when the link serves (ADR-0163 §8). */
  readonly until: (moment: string) => string;
  /** After the intro, when there is more than one field: the customer may come back for the rest. */
  readonly inParts: string;
  readonly stillMissing: string;
  readonly enough: string;
  readonly enoughAfterSending: string;
  readonly complete: string;
  readonly completeAfterSending: string;
  /** After the thanks, when nothing is left to do here. */
  readonly closeNow: string;
  /** The title of a link that does not work, and what to do instead: never why (ADR-0145 §6). */
  readonly unavailableTitle: string;
  readonly unavailable: string;
  readonly requiredTitle: string;
  readonly optionalTitle: string;
  /** Beside the name of a required field whose control cannot say it, only for a screen reader. */
  readonly required: string;
  /** Over the fields with a value the link may still change (ADR-0163 §8), and what may be done with them. */
  readonly receivedTitle: string;
  readonly mayStill: Readonly<Record<'REPLACE' | 'ADD' | 'BOTH', string>>;
  readonly received: string;
  readonly replace: string;
  readonly newAnswer: string;
  readonly newFiles: string;
  readonly addFiles: string;
  readonly blankChangesNothing: string;
  readonly unchanged: string;
  readonly replacesAllFiles: string;
  readonly moreFiles: (count: number, megabytes: number) => string;
  readonly chooseOne: string;
  readonly yes: string;
  readonly no: string;
  readonly unanswered: string;
  readonly send: string;
  /** Beside the button, where files may be sent: without its script, the page cannot show how the upload goes. */
  readonly filesTakeTime: string;
  /** What the script of the files says (ADR-0163 §9). */
  readonly script: Omit<FieldRequestScriptSettings, 'maxFileBytes' | 'tooLarge'> & { readonly tooLarge: (megabytes: number) => string };
  readonly review: string;
  readonly partlySaved: string;
  /** Over what was not saved and has no control left to correct it. */
  readonly notSaved: string;
  readonly restSaved: string;
  readonly unreadable: string;
  readonly files: (count: number, megabytes: number) => string;
  readonly fileTypes: (names: string) => string;
  readonly categories: Readonly<Record<FileCategory, string>>;
  readonly problems: Readonly<Record<FieldAnswerProblem, string>>;
}

const COPY: Readonly<Record<CustomerLanguage, FieldRequestPageCopy>> = {
  es: {
    completeTitle: 'Solicitud completa',
    ticket: (number) => `Ticket ${number}`,
    until: (moment) => `Tienes hasta el ${moment}, o hasta que se resuelva tu ticket.`,
    inParts: 'Puedes enviar lo que tengas ahora y volver con este mismo enlace por el resto.',
    stillMissing: 'Guardamos lo que enviaste. Todavía faltan estos datos.',
    enough: 'Ya tenemos lo necesario.',
    enoughAfterSending: 'Gracias, ya tenemos lo necesario.',
    complete: 'Ya tenemos todos los datos.',
    completeAfterSending: 'Gracias, ya tenemos todos los datos.',
    closeNow: 'Ya puedes cerrar esta página.',
    unavailableTitle: 'Este enlace ya no está disponible',
    unavailable: 'Si todavía necesitas enviarnos algo, responde al correo que recibiste.',
    requiredTitle: 'Datos necesarios',
    optionalTitle: 'Opcional: si los tienes, nos ayudan a avanzar',
    required: 'obligatorio',
    receivedTitle: 'Lo que ya tenemos',
    mayStill: { REPLACE: 'Todavía puedes corregir lo que enviaste.', ADD: 'Todavía puedes agregar archivos.', BOTH: 'Todavía puedes corregir lo que enviaste y agregar archivos.' },
    received: 'Ya lo recibimos',
    replace: 'Reemplazar',
    newAnswer: 'Respuesta nueva',
    newFiles: 'Archivos nuevos',
    addFiles: 'Agregar archivos',
    blankChangesNothing: 'Si no respondes, no cambia nada.',
    unchanged: 'Dejar como está',
    replacesAllFiles: 'Los archivos nuevos toman el lugar de todos los anteriores.',
    moreFiles: (count, megabytes) => (count === 1 ? `Puedes agregar un archivo más, de hasta ${String(megabytes)} MB.` : `Puedes agregar hasta ${String(count)} archivos más, de ${String(megabytes)} MB cada uno.`),
    chooseOne: 'Elige una opción',
    yes: 'Sí',
    no: 'No',
    unanswered: 'Sin responder',
    send: 'Enviar',
    filesTakeTime: 'Si adjuntas archivos, el envío puede tardar unos minutos. No cierres esta página hasta que termine.',
    script: {
      remove: 'Quitar',
      tooLarge: (megabytes) => `Supera el máximo de ${String(megabytes)} MB.`,
      removeTooLarge: 'Quita los archivos que superan el máximo y vuelve a enviar.',
      sending: 'Enviando los archivos…',
      saving: 'Ya casi está. Estamos guardando lo que enviaste.',
      failed: 'No pudimos enviarlo. Revisa tu conexión e inténtalo de nuevo.',
      refused: {
        413: 'Los archivos pesan demasiado para enviarlos juntos. Envía menos a la vez.',
        429: 'Recibimos muchos envíos seguidos. Espera unos minutos e inténtalo de nuevo.',
      },
    },
    review: 'Revisa los campos marcados.',
    partlySaved: 'Guardamos lo demás. Revisa los campos marcados.',
    notSaved: 'No pudimos guardar esto:',
    restSaved: 'Guardamos lo demás, menos esto:',
    unreadable: 'No pudimos leer lo que enviaste. Inténtalo de nuevo.',
    files: (count, megabytes) => (count === 1 ? `Un archivo, de hasta ${String(megabytes)} MB.` : `Hasta ${String(count)} archivos, de ${String(megabytes)} MB cada uno.`),
    fileTypes: (names) => `Tipos: ${names}.`,
    categories: { IMAGE: 'imágenes', PDF: 'PDF', DOCUMENT: 'documentos', SPREADSHEET: 'hojas de cálculo', PRESENTATION: 'presentaciones', VIDEO: 'videos', OTHER: 'otros archivos' },
    problems: {
      REQUIRED: 'Completa este campo.',
      TYPE: 'Este valor no es válido.',
      EMPTY: 'Completa este campo.',
      TOO_LONG: 'El texto es demasiado largo.',
      MULTILINE: 'Escríbelo en una sola línea.',
      INVALID_DATE: 'Escribe una fecha válida.',
      NOT_AN_OPTION: 'Elige una de las opciones.',
      TOO_MANY_FILES: 'Elige menos archivos.',
      FILE_TYPE: 'Uno de los archivos es de un tipo que no aceptamos. Elige otros.',
      FILE_MACROS: 'Uno de los archivos de Excel (.xls) tiene macros o una contraseña, y por seguridad no podemos recibirlo. Guárdalo como .xlsx sin contraseña y vuelve a elegirlo.',
      FILE_NAME: 'Cambia el nombre del archivo y vuelve a elegirlo.',
      FILE_EMPTY: 'Uno de los archivos está vacío. Elige otros.',
      FILE_TOO_LARGE: 'Uno de los archivos es demasiado pesado. Elige otros.',
      FILE_REJECTED: 'No pudimos aceptar uno de los archivos. Elige otros.',
      FILES_QUOTA: 'Los archivos superan el máximo de este ticket. Elige menos archivos o unos más livianos.',
      TOO_MANY_CHANGES: 'Ya cambiaste los archivos muchas veces. Para enviarnos otros, responde al correo que recibiste.',
      FILES_FULL: 'Ya no admite más archivos.',
      CHANGED: 'Este dato ya no se puede cambiar.',
      FILES_LATER: 'No pudimos recibir los archivos. Inténtalo de nuevo en unos minutos.',
    },
  },
  en: {
    completeTitle: 'Request complete',
    ticket: (number) => `Ticket ${number}`,
    until: (moment) => `You have until ${moment}, or until your ticket is resolved.`,
    inParts: 'You can send what you have now and come back with this same link for the rest.',
    stillMissing: 'We saved what you sent. These details are still missing.',
    enough: 'We already have what we need.',
    enoughAfterSending: 'Thank you, we have what we need.',
    complete: 'We already have all the details.',
    completeAfterSending: 'Thank you, we have all the details.',
    closeNow: 'You can close this page now.',
    unavailableTitle: 'This link is no longer available',
    unavailable: 'If you still need to send us something, reply to the e-mail you received.',
    requiredTitle: 'What we need',
    optionalTitle: 'Optional: if you have them, they help us move forward',
    required: 'required',
    receivedTitle: 'What we already have',
    mayStill: { REPLACE: 'You can still correct what you sent.', ADD: 'You can still add files.', BOTH: 'You can still correct what you sent and add files.' },
    received: 'We received it',
    replace: 'Replace',
    newAnswer: 'New answer',
    newFiles: 'New files',
    addFiles: 'Add files',
    blankChangesNothing: 'If you leave it blank, nothing changes.',
    unchanged: 'Leave as it is',
    replacesAllFiles: 'The new files take the place of all the previous ones.',
    moreFiles: (count, megabytes) => (count === 1 ? `You can add one more file, up to ${String(megabytes)} MB.` : `You can add up to ${String(count)} more files, ${String(megabytes)} MB each.`),
    chooseOne: 'Choose an option',
    yes: 'Yes',
    no: 'No',
    unanswered: 'No answer',
    send: 'Send',
    filesTakeTime: 'If you attach files, sending may take a few minutes. Do not close this page until it finishes.',
    script: {
      remove: 'Remove',
      tooLarge: (megabytes) => `It is over the limit of ${String(megabytes)} MB.`,
      removeTooLarge: 'Remove the files over the limit and send again.',
      sending: 'Sending the files…',
      saving: 'Almost there. We are saving what you sent.',
      failed: 'We could not send it. Check your connection and try again.',
      refused: {
        413: 'The files are too large to send together. Send fewer at a time.',
        429: 'We received many sends in a row. Wait a few minutes and try again.',
      },
    },
    review: 'Check the marked fields.',
    partlySaved: 'We saved the rest. Check the marked fields.',
    notSaved: 'We could not save this:',
    restSaved: 'We saved the rest, except this:',
    unreadable: 'We could not read what you sent. Please try again.',
    files: (count, megabytes) => (count === 1 ? `One file, up to ${String(megabytes)} MB.` : `Up to ${String(count)} files, ${String(megabytes)} MB each.`),
    fileTypes: (names) => `Types: ${names}.`,
    categories: { IMAGE: 'images', PDF: 'PDF', DOCUMENT: 'documents', SPREADSHEET: 'spreadsheets', PRESENTATION: 'presentations', VIDEO: 'videos', OTHER: 'other files' },
    problems: {
      REQUIRED: 'Fill in this field.',
      TYPE: 'This value is not valid.',
      EMPTY: 'Fill in this field.',
      TOO_LONG: 'The text is too long.',
      MULTILINE: 'Write it on a single line.',
      INVALID_DATE: 'Enter a valid date.',
      NOT_AN_OPTION: 'Choose one of the options.',
      TOO_MANY_FILES: 'Choose fewer files.',
      FILE_TYPE: 'One of the files is of a type we do not accept. Choose others.',
      FILE_MACROS: 'One of the Excel files (.xls) has macros or a password, so for security we cannot accept it. Save it as .xlsx without a password and choose it again.',
      FILE_NAME: 'Rename the file and choose it again.',
      FILE_EMPTY: 'One of the files is empty. Choose others.',
      FILE_TOO_LARGE: 'One of the files is too large. Choose others.',
      FILE_REJECTED: 'We could not accept one of the files. Choose others.',
      FILES_QUOTA: 'The files are over the limit of this ticket. Choose fewer or lighter files.',
      TOO_MANY_CHANGES: 'You have changed the files many times. To send us others, reply to the e-mail you received.',
      FILES_FULL: 'It takes no more files.',
      CHANGED: 'This can no longer be changed.',
      FILES_LATER: 'We could not receive the files. Try again in a few minutes.',
    },
  },
};

const NOT_A_NUMBER: Readonly<Record<CustomerLanguage, string>> = { es: 'Escribe un número, sin separador de miles.', en: 'Enter a number, without a thousands separator.' };

export const fieldRequestCopyOf = (locale: CustomerLanguage): FieldRequestPageCopy => COPY[locale];

export const problemTextOf = (locale: CustomerLanguage, type: string, problem: FieldAnswerProblem): string => (type === 'NUMBER' && problem === 'TYPE' ? NOT_A_NUMBER[locale] : COPY[locale].problems[problem]);
