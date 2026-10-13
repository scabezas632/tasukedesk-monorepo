import type { EscalationNoticeSettings } from '@tasuke/sdk';
import { fillTemplate, templateTooLong, unknownTemplateFields } from './template-fields';

/**
 * The fields an escalation notice may hold (ADR-0053 §2): the ticket number, the product's name and the contact's first name (empty when the contact has no name). Never
 * the ticket's subject, a message nor anything about the escalation. The API is the authority and refuses any other one; the panel offers these in its field picker.
 */
export const ESCALATION_NOTICE_FIELDS = ['ticket.number', 'product.name', 'contact.firstName'] as const;
export type EscalationNoticeField = (typeof ESCALATION_NOTICE_FIELDS)[number];

/** The template filled with sample values in one pass, as the API fills it. */
export const previewEscalationNotice = (template: string, values: Readonly<Record<EscalationNoticeField, string>>): string => fillTemplate(template, values);

/** The fields of a template the API would refuse, in the order they appear. */
export const unknownEscalationNoticeFields = (template: string): string[] => unknownTemplateFields(template, ESCALATION_NOTICE_FIELDS);

/** The longest body the API keeps, counted as the acknowledgement's: code points of the trimmed NFC text. */
export const MAX_ESCALATION_NOTICE_CHARACTERS = 2000;
export const escalationNoticeTooLong = (text: string): boolean => templateTooLong(text, MAX_ESCALATION_NOTICE_CHARACTERS);

export type { EscalationNoticeSettings };
