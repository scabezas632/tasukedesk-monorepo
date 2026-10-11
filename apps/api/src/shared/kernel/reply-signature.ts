import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { characterCount } from './text.js';

/**
 * The smart fields of a product's reply signature (ADR-0048 §8, decision P6): the agent's display name, the product's name, the name of the ticket's owner
 * team and the ticket number. Nothing else: never the agent's own e-mail (replies must come back to the ticket's mailbox). Kept in the kernel because two
 * contexts read the rule: products validates the template when an admin saves it, ticketing renders it when `ReplyToCustomer` writes a reply.
 */
export const SIGNATURE_FIELDS: ReadonlySet<string> = new Set(['agent.displayName', 'product.name', 'team.name', 'ticket.number']);

/** Generous for a few lines of text, small enough for an e-mail footer. Characters (code points), as the API schema counts. */
export const MAX_SIGNATURE_LENGTH = 1000;

export type SignatureTemplateProblem = 'UNKNOWN_FIELD' | 'MALFORMED' | 'TOO_LONG';

export interface SignatureValues {
  readonly agentDisplayName: string;
  readonly productName: string;
  readonly teamName: string;
  readonly ticketNumber: string;
}

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;

/**
 * A template as an admin saved it: trimmed, NFC, at most `MAX_SIGNATURE_LENGTH` characters, every `{{ … }}` a known smart field and no brace left over;
 * `null` when it is empty (no signature). The problem names a kind, never the text.
 */
export function parseSignatureTemplate(raw: string): Result<string | null, SignatureTemplateProblem> {
  const template = raw.trim().normalize('NFC');
  if (template === '') return Ok(null);
  if (characterCount(template) > MAX_SIGNATURE_LENGTH) return Err('TOO_LONG');
  if (template.includes('\u0000')) return Err('MALFORMED');
  for (const [, name] of template.matchAll(FIELD)) {
    if (name === undefined || name === '') return Err('MALFORMED');
    if (!SIGNATURE_FIELDS.has(name)) return Err('UNKNOWN_FIELD');
  }
  // Whatever is left once the fields are out has no brace pair: an unclosed or stray one is a mistake the admin should see now, not the customer later.
  if (/\{\{|\}\}/.test(template.replace(FIELD, ''))) return Err('MALFORMED');
  return Ok(template);
}

/** Fills a parsed template in one pass: a value is plain text, so a value that looks like a field is never expanded again. */
export function renderSignature(template: string, values: SignatureValues): string {
  const byField: Record<string, string> = {
    'agent.displayName': values.agentDisplayName,
    'product.name': values.productName,
    'team.name': values.teamName,
    'ticket.number': values.ticketNumber,
  };
  return template.replace(FIELD, (match, name: string) => byField[name] ?? match);
}
