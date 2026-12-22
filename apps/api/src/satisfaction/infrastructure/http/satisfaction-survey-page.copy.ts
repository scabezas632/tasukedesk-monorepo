import { ratingValuesOf, SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionScale as SatisfactionScaleType } from '../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyLocale } from '../../application/satisfaction-survey-locale.js';

/** The words of the page that say what the system does. The question, the thanks and the footer are the product's (ADR-0163 §5). */
const COPY = {
  es: {
    ticket: (number: string) => `Ticket ${number}`,
    comment: 'Comentario (opcional)',
    submit: 'Enviar calificación',
    thanks: 'Gracias por tu respuesta',
    changeUntil: (moment: string) => `Puedes cambiarla hasta el ${moment}.`,
    change: 'Cambiar mi respuesta',
    expired: 'Esta encuesta ya no acepta respuestas',
    invalid: 'Este enlace no es válido',
    invalidNext: 'Si necesitas ayuda, responde al correo que recibiste.',
    invalidRating: 'Elige una calificación válida.',
    recorded: 'Registramos tu calificación.',
    reasons: '¿Qué podríamos mejorar? (opcional)',
    sendDetails: 'Enviar',
  },
  en: {
    ticket: (number: string) => `Ticket ${number}`,
    comment: 'Comment (optional)',
    submit: 'Submit rating',
    thanks: 'Thank you for your feedback',
    changeUntil: (moment: string) => `You can change it until ${moment}.`,
    change: 'Change my answer',
    expired: 'This survey no longer accepts responses',
    invalid: 'This link is not valid',
    invalidNext: 'If you need help, reply to the e-mail you received.',
    invalidRating: 'Choose a valid rating.',
    recorded: 'We recorded your rating.',
    reasons: 'What could we improve? (optional)',
    sendDetails: 'Send',
  },
} as const;

/** The name of each value, from the worst to the best. */
const NAMES: Readonly<Record<SatisfactionSurveyLocale, Readonly<Record<SatisfactionScaleType, readonly string[]>>>> = {
  es: {
    [SatisfactionScale.THUMBS]: ['Malo', 'Bueno'],
    [SatisfactionScale.ONE_TO_THREE]: ['Mala', 'Regular', 'Buena'],
    [SatisfactionScale.ONE_TO_FIVE]: ['Muy mala', 'Mala', 'Regular', 'Buena', 'Muy buena'],
  },
  en: {
    [SatisfactionScale.THUMBS]: ['Bad', 'Good'],
    [SatisfactionScale.ONE_TO_THREE]: ['Bad', 'Okay', 'Good'],
    [SatisfactionScale.ONE_TO_FIVE]: ['Very bad', 'Bad', 'Okay', 'Good', 'Very good'],
  },
};

export function surveyCopyOf(locale: SatisfactionSurveyLocale) {
  return COPY[locale];
}

export interface NamedRating {
  readonly value: number;
  readonly name: string;
}

/** The values of a scale with their names, from the worst to the best. */
export const namedRatingsOf = (scale: SatisfactionScaleType, locale: SatisfactionSurveyLocale): readonly NamedRating[] =>
  ratingValuesOf(scale).map((value, index) => ({ value, name: NAMES[locale][scale][index] ?? String(value) }));
