import type { CustomerLanguage } from './reply-settings.js';
import type { Result } from './result.js';
import { parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';

/**
 * The fields of a product's escalation notice (ADR-0053 §2): the ticket number, the product's name and the contact's first name. Nothing else: never the
 * content of a message, the ticket's subject (a rewrite of the help desk is internal), its excerpt, anything of the escalation (its team, level, reason,
 * summary, status or who took it) nor the fields of the signature (golden rules 1 and 2). Kept in the kernel because two contexts read the rule: products
 * validates the template when an admin saves it, ticketing renders it when the notice leaves.
 */
export const ESCALATION_NOTICE_FIELDS: ReadonlySet<string> = new Set(['ticket.number', 'product.name', 'contact.firstName']);

/** ADR-0053 §2: a plain-text body of up to 2,000 characters, counted as the acknowledgement's. */
export const MAX_ESCALATION_NOTICE_LENGTH = 2000;

/** ADR-0053 §2: `{{contact.firstName}}` is the first word of the contact's name, cut to this many characters. */
export const MAX_CONTACT_FIRST_NAME = 40;

/**
 * ADR-0053 §5 and "Puntos resueltos" 2: the notice waits this long after the window opens, a fixed value in the pilot; an escalation made by mistake and
 * closed within the wait sends nothing. The notice of a rule on «escalation created» keeps it (ADR-0085 §9).
 */
export const ESCALATION_NOTICE_GRACE_MS = 5 * 60_000;

/** ADR-0053 §4.4: never two escalation notices to the same ticket within this time, even for different windows; a fixed value in the pilot. */
export const ESCALATION_NOTICE_SEPARATION_MS = 24 * 3_600_000;

export interface EscalationNoticeValues {
  readonly ticketNumber: string;
  readonly productName: string;
  /** Already passed through `contactFirstNameOf`. */
  readonly contactFirstName: string;
}

/** A template as an admin saved it: trimmed, NFC, at most 2,000 characters, every `{{ … }}` an allowed field; `null` when it is empty. */
export function parseEscalationNoticeTemplate(raw: string): Result<string | null, NoticeTemplateProblem> {
  return parseNoticeTemplate(raw, ESCALATION_NOTICE_FIELDS, MAX_ESCALATION_NOTICE_LENGTH);
}

/**
 * The contact's first name as the notice says it (ADR-0053 §2): the first word of the name, on one line and cut to `MAX_CONTACT_FIRST_NAME` characters of its
 * NFC form, never inside one; empty when the contact has no name. A contact the intake named by its address has no name: an address is never a first name.
 */
export function contactFirstNameOf(name: string | null): string {
  if (name === null) return '';
  const [first = ''] = name.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim().split(/\s+/u);
  if (first.includes('@')) return '';
  return [...first].slice(0, MAX_CONTACT_FIRST_NAME).join('');
}

/** Fills a parsed template in one pass: a value is plain text, so a value that looks like a field is never expanded again. */
export function renderEscalationNotice(template: string, values: EscalationNoticeValues): string {
  return renderNoticeTemplate(template, { 'ticket.number': values.ticketNumber, 'product.name': values.productName, 'contact.firstName': values.contactFirstName });
}

/** ADR-0053 §3: the text the panel suggests, in the language of the product's customer. Spanish is the ADR's; it never names the team the ticket went to. */
export const DEFAULT_ESCALATION_NOTICE_TEMPLATES: Readonly<Record<CustomerLanguage, string>> = Object.freeze({
  es: 'Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro equipo de {{product.name}}. Seguimos a cargo y te vamos a escribir en este mismo hilo cuando tengamos novedades. No hace falta que respondas este correo.',
  en: 'Hello {{contact.firstName}}, your request {{ticket.number}} needs a review by another {{product.name}} team. We are still in charge and will write to you in this same thread as soon as we have news. There is no need to reply to this email.',
});

/** A product's escalation notice (ADR-0053 §1): off by default; on only with a valid template saved. Configuration, not personal data. */
export interface EscalationNoticeSettings {
  readonly enabled: boolean;
  /** A template parsed by `parseEscalationNoticeTemplate`, or `null` when none was saved. */
  readonly template: string | null;
}

export const DEFAULT_ESCALATION_NOTICE_SETTINGS: EscalationNoticeSettings = Object.freeze({ enabled: false, template: null });
