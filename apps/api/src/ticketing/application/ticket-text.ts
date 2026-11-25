import type { Message } from '../domain/message.js';
import { withoutAddresses } from './customer-address-redaction.js';
import type { IntegrationText, MessageTextOptions, TicketTextRedaction } from './ports/ticket-texts.reader.js';

/**
 * Steps 1 and 2 of ADR-0104 §4: only what the customer wrote (cut as `options.cut` says, ADR-0073 §2) and plain text, never HTML (a MARKDOWN body as its text
 * without marks, ADR-0087 §9). Always from the stored message itself, the one source of where its quote and signature start, through `Message`'s own cuts, the
 * one place their rule lives (a position that cannot be trusted cuts the whole text). A MARKDOWN body is always an agent's and never has a quote or a
 * signature to cut.
 */
function writtenTextOf(message: Message, options: MessageTextOptions): string {
  if (message.bodyFormat === 'MARKDOWN') return message.plainText(options.image);
  return options.cut === 'SIGNATURE' ? message.textWithoutSignature() : message.textWithoutQuoteOrSignature();
}

/** Step 4: at most `maxLength` characters, counted in code points so that a character is never split in two. */
export function truncatedTo(text: string, maxLength: number | undefined): IntegrationText {
  if (maxLength === undefined) return { text, truncated: false };
  const characters = Array.from(text);
  return characters.length <= maxLength ? { text, truncated: false } : { text: characters.slice(0, maxLength).join(''), truncated: true };
}

/** The redaction of these exact addresses: the e-mail is replaced before the cut, so that a cut never leaves a piece of an address behind. */
export function redactionWith(addresses: readonly string[], mark: string): TicketTextRedaction {
  const redact = (text: string): string => withoutAddresses(text, addresses, mark);
  return {
    redact,
    messageText: (message: Message, options) => truncatedTo(redact(writtenTextOf(message, options)), options.maxLength),
  };
}
