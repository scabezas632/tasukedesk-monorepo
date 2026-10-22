import type { Result } from './result.js';
import { parseNoticeTemplate, renderNoticeTemplate } from './notice-template.js';
import type { NoticeTemplateProblem } from './notice-template.js';

/**
 * The fields of a quick reply (ADR-0078 §4): the contact's first name (the ADR-0053 rule), the ticket number, the product's name and the display name of the
 * agent who inserts it (as in the signature, ADR-0048 §8). Nothing else: never the contact's e-mail, phone or full name (golden rule 7), the ticket's subject
 * (it may be internal, ADR-0039), the content of a message, anything of an escalation, nor the team's name (the picker shows where a reply comes from). Kept in
 * the kernel with the other template rules: canned-responses validates the text when it is saved and renders it when an agent inserts it.
 */
export const CANNED_RESPONSE_FIELDS: ReadonlySet<string> = new Set(['contact.firstName', 'ticket.number', 'product.name', 'agent.displayName']);

/** ADR-0078 §4: a plain-text body of up to 5,000 characters, counted as the acknowledgement's (code points of the trimmed NFC text). */
export const MAX_CANNED_RESPONSE_LENGTH = 5000;

export interface CannedResponseValues {
  /** Already passed through `contactFirstNameOf` (ADR-0053 §2): empty when the contact has no name. */
  readonly contactFirstName: string;
  readonly ticketNumber: string;
  readonly productName: string;
  readonly agentDisplayName: string;
}

/** A quick reply's text as it is saved: trimmed, NFC, at most 5,000 characters, every `{{ … }}` an allowed field; `null` when it is empty. */
export function parseCannedResponseTemplate(raw: string): Result<string | null, NoticeTemplateProblem> {
  return parseNoticeTemplate(raw, CANNED_RESPONSE_FIELDS, MAX_CANNED_RESPONSE_LENGTH);
}

/** Fills a parsed text in one pass (ADR-0078 §5, on insert): a value is plain text, so a value that looks like a field is never expanded again. */
export function renderCannedResponse(template: string, values: CannedResponseValues): string {
  return renderNoticeTemplate(template, {
    'contact.firstName': values.contactFirstName,
    'ticket.number': values.ticketNumber,
    'product.name': values.productName,
    'agent.displayName': values.agentDisplayName,
  });
}
