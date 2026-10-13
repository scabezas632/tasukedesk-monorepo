import type { CustomerLanguage } from './reply-settings.js';
import type { Result } from './result.js';
import { parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';

/**
 * The fields of a product's acknowledgement of a new e-mail ticket (ADR-0050 §2): the ticket number, the ticket's subject and the product's name. Nothing
 * else: never the body of a message, the name of an agent or anything else of the ticket (golden rule 1). Kept in the kernel because two contexts read the
 * rule: products validates the template when an admin saves it, ticketing renders it when the acknowledgement leaves.
 */
export const ACKNOWLEDGEMENT_FIELDS: ReadonlySet<string> = new Set(['ticket.number', 'ticket.subject', 'product.name']);

/** ADR-0050 §2: a plain-text body of up to 2,000 characters (code points of the trimmed NFC text, as the API schema counts). */
export const MAX_ACKNOWLEDGEMENT_LENGTH = 2000;

/** ADR-0050 §2: `{{ticket.subject}}` repeats what the sender wrote, cut to this many characters and kept on one line. */
export const MAX_ACKNOWLEDGEMENT_SUBJECT = 120;

export type AcknowledgementTemplateProblem = NoticeTemplateProblem;

export interface AcknowledgementValues {
  readonly ticketNumber: string;
  /** Already passed through `acknowledgementSubjectOf`. */
  readonly ticketSubject: string;
  readonly productName: string;
}

/**
 * A template as an admin saved it: trimmed, NFC, at most `MAX_ACKNOWLEDGEMENT_LENGTH` characters, every `{{ … }}` an allowed field and no brace left over;
 * `null` when it is empty. The problem names a kind, never the text.
 */
export function parseAcknowledgementTemplate(raw: string): Result<string | null, AcknowledgementTemplateProblem> {
  return parseNoticeTemplate(raw, ACKNOWLEDGEMENT_FIELDS, MAX_ACKNOWLEDGEMENT_LENGTH);
}

/**
 * The ticket's subject as an acknowledgement may repeat it (ADR-0050 §2): line breaks and other control characters become one space (it stays one line), and
 * it is cut to `MAX_ACKNOWLEDGEMENT_SUBJECT` characters of its NFC form (the unit of the template's limit), never inside one. Empty for a ticket without subject.
 */
export function acknowledgementSubjectOf(subject: string | null): string {
  if (subject === null) return '';
  const line = subject.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
  return [...line].slice(0, MAX_ACKNOWLEDGEMENT_SUBJECT).join('').trimEnd();
}

/** Fills a parsed template in one pass: a value is plain text, so a value that looks like a field is never expanded again. */
export function renderAcknowledgement(template: string, values: AcknowledgementValues): string {
  return renderNoticeTemplate(template, { 'ticket.number': values.ticketNumber, 'ticket.subject': values.ticketSubject, 'product.name': values.productName });
}

/** ADR-0050 §3: the text the panel offers, in the language of the product's customer; it names the ticket number and nothing the sender wrote. */
export const DEFAULT_ACKNOWLEDGEMENT_TEMPLATES: Readonly<Record<CustomerLanguage, string>> = Object.freeze({
  es: [
    'Hola:',
    '',
    'Recibimos tu mensaje y lo registramos con el número {{ticket.number}}. Te responderemos lo antes posible.',
    '',
    'Si quieres agregar algo, responde a este correo.',
    '',
    'Equipo de {{product.name}}',
  ].join('\n'),
  en: [
    'Hello,',
    '',
    'We received your message and logged it as ticket {{ticket.number}}. We will reply as soon as we can.',
    '',
    'To add anything, reply to this email.',
    '',
    'The {{product.name}} team',
  ].join('\n'),
});

/** A product's acknowledgement (ADR-0050 §1): off by default; on only with a valid template saved. Configuration, not personal data. */
export interface AcknowledgementSettings {
  readonly enabled: boolean;
  /** A template parsed by `parseAcknowledgementTemplate`, or `null` when none was saved. */
  readonly template: string | null;
}

export const DEFAULT_ACKNOWLEDGEMENT_SETTINGS: AcknowledgementSettings = Object.freeze({ enabled: false, template: null });
