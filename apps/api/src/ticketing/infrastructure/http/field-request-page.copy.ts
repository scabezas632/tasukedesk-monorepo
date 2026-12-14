import { FileCategory } from '../../../shared/kernel/file-category.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import type { FieldAnswerProblem } from '../../application/field-request-answers.js';

/** The words of the page of a request (ADR-0145 §6), for a customer: no jargon, and what to do next to each problem. */
export interface FieldRequestPageCopy {
  readonly title: string;
  /** The title once nothing is left to complete. */
  readonly completeTitle: string;
  readonly ticket: (number: string) => string;
  readonly intro: string;
  readonly stillMissing: string;
  readonly enough: string;
  readonly enoughAfterSending: string;
  readonly complete: string;
  readonly completeAfterSending: string;
  readonly unavailable: string;
  readonly optionalTitle: string;
  readonly required: string;
  readonly chooseOne: string;
  readonly yes: string;
  readonly no: string;
  readonly send: string;
  readonly review: string;
  readonly partlySaved: string;
  readonly unreadable: string;
  readonly files: (count: number, megabytes: number) => string;
  readonly fileTypes: (names: string) => string;
  readonly categories: Readonly<Record<FileCategory, string>>;
  readonly problems: Readonly<Record<FieldAnswerProblem, string>>;
}

const COPY: Readonly<Record<CustomerLanguage, FieldRequestPageCopy>> = {
  es: {
    title: 'Completa tu solicitud',
    completeTitle: 'Solicitud completa',
    ticket: (number) => `Ticket ${number}`,
    intro: 'Necesitamos estos datos para avanzar.',
    stillMissing: 'Guardamos lo que enviaste. Todavía faltan estos datos.',
    enough: 'Ya tenemos lo necesario.',
    enoughAfterSending: 'Gracias, ya tenemos lo necesario.',
    complete: 'Ya tenemos todos los datos.',
    completeAfterSending: 'Gracias, ya tenemos todos los datos.',
    unavailable: 'Este enlace ya no está disponible.',
    optionalTitle: 'Opcional: si los tienes, nos ayudan a avanzar',
    required: 'Obligatorio',
    chooseOne: 'Elige una opción',
    yes: 'Sí',
    no: 'No',
    send: 'Enviar',
    review: 'Revisa los campos marcados.',
    partlySaved: 'Guardamos lo demás. Revisa los campos marcados.',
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
      FILE_NAME: 'Cambia el nombre del archivo y vuelve a elegirlo.',
      FILE_EMPTY: 'Uno de los archivos está vacío. Elige otros.',
      FILE_TOO_LARGE: 'Uno de los archivos es demasiado pesado. Elige otros.',
      FILE_REJECTED: 'No pudimos aceptar uno de los archivos. Elige otros.',
      FILES_QUOTA: 'Los archivos superan el máximo de este ticket. Elige menos archivos o unos más livianos.',
      FILES_LATER: 'No pudimos recibir los archivos. Inténtalo de nuevo en unos minutos.',
    },
  },
  en: {
    title: 'Complete your request',
    completeTitle: 'Request complete',
    ticket: (number) => `Ticket ${number}`,
    intro: 'We need these details to move forward.',
    stillMissing: 'We saved what you sent. These details are still missing.',
    enough: 'We already have what we need.',
    enoughAfterSending: 'Thank you, we have what we need.',
    complete: 'We already have all the details.',
    completeAfterSending: 'Thank you, we have all the details.',
    unavailable: 'This link is no longer available.',
    optionalTitle: 'Optional: if you have them, they help us move forward',
    required: 'Required',
    chooseOne: 'Choose an option',
    yes: 'Yes',
    no: 'No',
    send: 'Send',
    review: 'Check the marked fields.',
    partlySaved: 'We saved the rest. Check the marked fields.',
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
      FILE_NAME: 'Rename the file and choose it again.',
      FILE_EMPTY: 'One of the files is empty. Choose others.',
      FILE_TOO_LARGE: 'One of the files is too large. Choose others.',
      FILE_REJECTED: 'We could not accept one of the files. Choose others.',
      FILES_QUOTA: 'The files are over the limit of this ticket. Choose fewer or lighter files.',
      FILES_LATER: 'We could not receive the files. Try again in a few minutes.',
    },
  },
};

const NOT_A_NUMBER: Readonly<Record<CustomerLanguage, string>> = { es: 'Escribe un número, sin separador de miles.', en: 'Enter a number, without a thousands separator.' };

export const fieldRequestCopyOf = (locale: CustomerLanguage): FieldRequestPageCopy => COPY[locale];

export const problemTextOf = (locale: CustomerLanguage, type: string, problem: FieldAnswerProblem): string => (type === 'NUMBER' && problem === 'TYPE' ? NOT_A_NUMBER[locale] : COPY[locale].problems[problem]);
