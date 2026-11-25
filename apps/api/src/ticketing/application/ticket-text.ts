import type { Message } from '../domain/message.js';
import { plainTextOf } from '../../shared/kernel/message-body.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { withoutAddresses } from './customer-address-redaction.js';
import type { IntegrationText, MessageTextOptions, MessageTextSource, TicketTextRedaction } from './ports/ticket-texts.reader.js';

/**
 * The parts of a message its text is taken from, from the message's snapshot or from a view that already read it (the panel's agent view): its body, its format
 * and where the customer's quote and signature start (ADR-0073 §2), so the text never needs the message to be read again.
 */
export function messageTextSourceOf(message: {
  readonly body: string;
  readonly bodyFormat: MessageBodyFormat;
  readonly email?: { readonly quoteStart: number | null; readonly signatureStart?: number | null | undefined } | null | undefined;
}): MessageTextSource {
  return { body: message.body, bodyFormat: message.bodyFormat, quoteStart: message.email?.quoteStart ?? null, signatureStart: message.email?.signatureStart ?? null };
}

/** The body before the first of these cuts, with the blanks before it; the whole body without one. */
const bodyBefore = (body: string, cuts: readonly (number | null)[]): string => {
  const at = cuts.filter((cut): cut is number => cut !== null);
  return at.length === 0 ? body : body.slice(0, Math.min(...at)).trimEnd();
};

/**
 * Steps 1 and 2 of ADR-0104 §4: only what the customer wrote (cut as `options.cut` says, ADR-0073 §2) and plain text, never HTML (a MARKDOWN body as its text
 * without marks, ADR-0087 §9). A MARKDOWN body is always an agent's and never has a quote or a signature to cut. The same rules as `Message`'s own
 * `textWithoutSignature`, `textWithoutQuoteOrSignature` and `plainText` (a test holds them equal).
 */
function writtenTextOf(source: MessageTextSource, options: MessageTextOptions): string {
  if (source.bodyFormat === 'MARKDOWN') return plainTextOf(source.body, source.bodyFormat, options.image === undefined ? {} : { image: options.image });
  return bodyBefore(source.body, options.cut === 'SIGNATURE' ? [source.signatureStart] : [source.signatureStart, source.quoteStart]);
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
  const sourceText = (source: MessageTextSource, options: MessageTextOptions): IntegrationText => truncatedTo(redact(writtenTextOf(source, options)), options.maxLength);
  return {
    redact,
    sourceText,
    messageText: (message: Message, options) => sourceText(messageTextSourceOf(message.toSnapshot()), options),
  };
}
