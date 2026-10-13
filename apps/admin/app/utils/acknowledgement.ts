import type { AcknowledgementSettings } from '@tasuke/sdk';
import { fillTemplate, templateTooLong, unknownTemplateFields } from './template-fields';

/**
 * The fields an acknowledgement may hold (ADR-0050 §2): the ticket number, the ticket's subject and the product's name. Never the body of a message nor the name of an
 * agent. The API is the authority and refuses any other one; the panel offers these in its field picker and previews them.
 */
export const ACKNOWLEDGEMENT_FIELDS = ['ticket.number', 'ticket.subject', 'product.name'] as const;
export type AcknowledgementField = (typeof ACKNOWLEDGEMENT_FIELDS)[number];

/** The template filled with sample values in one pass, as the API fills it: a value that looks like a field is never expanded, an unknown field stays as written. */
export const previewAcknowledgement = (template: string, values: Readonly<Record<AcknowledgementField, string>>): string => fillTemplate(template, values);

/** The fields of a template the API would refuse, in the order they appear: the screen says so before the admin saves. */
export const unknownAcknowledgementFields = (template: string): string[] => unknownTemplateFields(template, ACKNOWLEDGEMENT_FIELDS);

/** The longest body the API keeps, in CHARACTERS: the code points of the trimmed NFC text (never UTF-16 units). */
export const MAX_ACKNOWLEDGEMENT_CHARACTERS = 2000;
export const acknowledgementTooLong = (text: string): boolean => templateTooLong(text, MAX_ACKNOWLEDGEMENT_CHARACTERS);

/** The subject as an acknowledgement repeats it (ADR-0050 §2): one line, at most 120 characters of its NFC form. The API does the same with the real one. */
export const sampleSubject = (subject: string): string => [...subject.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim()].slice(0, 120).join('');

export type { AcknowledgementSettings };
