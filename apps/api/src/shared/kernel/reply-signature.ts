import { escapeMarkdownText } from '@tasuke/contracts/message-markdown';
import type { MarkdownBlock, MarkdownInline } from '@tasuke/contracts/message-markdown';
import { checkMarkdownBody } from './message-body.js';
import type { MarkdownBodyRejection } from './message-body.js';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { characterCount } from './text.js';

/**
 * The smart fields of a product's reply signature (ADR-0048 §8, decision P6): the agent's display name, the product's name, the name of the ticket's owner
 * team and the ticket number. Nothing else: never the agent's own e-mail (replies must come back to the ticket's mailbox). Kept in the kernel because two
 * contexts read the rule: products validates the template when an admin saves it, ticketing renders it when `ReplyToCustomer` writes a reply.
 */
export const SIGNATURE_FIELDS: ReadonlySet<string> = new Set(['agent.displayName', 'product.name', 'team.name', 'ticket.number']);

/**
 * ADR-0087 §1 and assumption A3: the limit of the stored markdown, in characters (code points), as the API schema counts. Twice the 1,000 of the plain
 * signature, so a plain one escaped by the migration (each mark gains a backslash) always fits.
 */
export const MAX_SIGNATURE_LENGTH = 2000;

/**
 * Why a template is refused, a kind and never the text: a field the signature does not know, braces that are not a field, too long, outside the markdown
 * subset (ADR-0087 §2), a reference to a file that is not the signature's own, or a smart field where its value could not be literal text (a code span or
 * block, which shows escapes as they are, or the address of a link, which a value would change).
 */
export type SignatureTemplateProblem = 'UNKNOWN_FIELD' | 'MALFORMED' | 'TOO_LONG' | 'FIELD_OUTSIDE_TEXT' | MarkdownBodyRejection;

export interface SignatureValues {
  readonly agentDisplayName: string;
  readonly productName: string;
  readonly teamName: string;
  readonly ticketNumber: string;
}

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;
const HAS_FIELD = /\{\{[^{}]*\}\}/;

/** Whether a smart field sits where its value would not read as literal text: in code, or in the address of a link. */
const fieldOutsideText = (blocks: readonly MarkdownBlock[]): boolean => blocks.some(blockHasFieldOutsideText);

function blockHasFieldOutsideText(block: MarkdownBlock): boolean {
  switch (block.type) {
    case 'codeBlock':
      return HAS_FIELD.test(block.value);
    case 'quote':
      return fieldOutsideText(block.children);
    case 'list':
      return block.items.some((item) => inlinesHaveFieldOutsideText(item.children) || (item.list !== null && blockHasFieldOutsideText(item.list)));
    default:
      return inlinesHaveFieldOutsideText(block.children);
  }
}

function inlinesHaveFieldOutsideText(inlines: readonly MarkdownInline[]): boolean {
  return inlines.some((node) => {
    switch (node.type) {
      case 'code':
        return HAS_FIELD.test(node.value);
      case 'link':
        return HAS_FIELD.test(node.href) || inlinesHaveFieldOutsideText(node.children);
      case 'strong':
      case 'emphasis':
      case 'underline':
      case 'strike':
        return inlinesHaveFieldOutsideText(node.children);
      default:
        return false;
    }
  });
}

/**
 * A template as an admin saved it: trimmed, NFC, at most `MAX_SIGNATURE_LENGTH` characters, every `{{ … }}` a known smart field and no brace left over,
 * markdown of the subset (ADR-0087 §5) whose every `attachment:` reference is one of `attachmentIds`, the signature's own files, and whose smart fields are
 * all in text; `null` when it is empty (no signature). The problem names a kind, never the text.
 */
export function parseSignatureTemplate(raw: string, attachmentIds: readonly string[] = []): Result<string | null, SignatureTemplateProblem> {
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
  const markdown = checkMarkdownBody(template, attachmentIds);
  if (markdown.isErr()) return Err(markdown.unwrapErr());
  if (fieldOutsideText(markdown.unwrap().document.blocks)) return Err('FIELD_OUTSIDE_TEXT');
  return Ok(template);
}

/**
 * Fills a parsed template in one pass (ADR-0087 §5): each value goes in as literal escaped markdown, so a name with `**` or `[` never produces formatting or
 * a link, and a value that looks like a field is never expanded again. The result is markdown of the subset, as the template is.
 */
export function renderSignature(template: string, values: SignatureValues): string {
  const byField: Record<string, string> = {
    'agent.displayName': values.agentDisplayName,
    'product.name': values.productName,
    'team.name': values.teamName,
    'ticket.number': values.ticketNumber,
  };
  return template.replace(FIELD, (match, name: string) => {
    const value = byField[name];
    return value === undefined ? match : escapeMarkdownText(value);
  });
}
