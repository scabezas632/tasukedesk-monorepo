import { ratingValuesOf, SatisfactionScale, type SatisfactionScale as SatisfactionScaleType } from '../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyLocale } from '../../application/satisfaction-survey-locale.js';

const COPY = {
  es: {
    title: '¿Cómo te atendimos?',
    ticket: (number: string) => `Ticket ${number}`,
    comment: 'Comentario (opcional)',
    submit: 'Enviar calificación',
    thanks: 'Gracias por tu respuesta.',
    expired: 'Esta encuesta ya no acepta respuestas.',
    invalid: 'Este enlace no es válido.',
    invalidRating: 'Elige una calificación válida.',
    recorded: 'Registramos tu calificación.',
    reasons: '¿Qué podríamos mejorar? (opcional)',
    sendDetails: 'Enviar',
    thumbsDown: 'Malo',
    thumbsUp: 'Bueno',
  },
  en: {
    title: 'How did we help you?',
    ticket: (number: string) => `Ticket ${number}`,
    comment: 'Comment (optional)',
    submit: 'Submit rating',
    thanks: 'Thank you for your feedback.',
    expired: 'This survey no longer accepts responses.',
    invalid: 'This link is not valid.',
    invalidRating: 'Choose a valid rating.',
    recorded: 'We recorded your rating.',
    reasons: 'What could we improve? (optional)',
    sendDetails: 'Send',
    thumbsDown: 'Bad',
    thumbsUp: 'Good',
  },
} as const;

export function surveyCopyOf(locale: SatisfactionSurveyLocale) {
  return COPY[locale];
}

export function ratingLabelOf(scale: SatisfactionScaleType, value: number, locale: SatisfactionSurveyLocale): string {
  if (scale === SatisfactionScale.THUMBS) return value === 1 ? surveyCopyOf(locale).thumbsUp : surveyCopyOf(locale).thumbsDown;
  return String(value);
}

export function ratingValuesFor(scale: SatisfactionScaleType): readonly number[] {
  return ratingValuesOf(scale);
}
