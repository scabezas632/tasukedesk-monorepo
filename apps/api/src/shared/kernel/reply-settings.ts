import { inlineReferencesOf } from './message-body.js';
import type { MessageBodyFormat } from './message-body.js';

/**
 * How a product's replies to the customer leave (ADR-0008, ADR-0048 §8, decisions P4 and P6): the vocabulary products keeps and ticketing reads. The values
 * are configuration, not personal data.
 */

/** The display name of the sender (ADR-0048 §8): «Ana Pérez · Producto X» (default) or the owner team's name only. The address is always the product's mailbox. */
export const SenderNameOption = {
  AGENT_AND_PRODUCT: 'AGENT_AND_PRODUCT',
  PRODUCT_ONLY: 'PRODUCT_ONLY',
} as const;
export type SenderNameOption = (typeof SenderNameOption)[keyof typeof SenderNameOption];
export const SENDER_NAME_OPTIONS: readonly SenderNameOption[] = Object.freeze(Object.values(SenderNameOption));

/** The language of the system texts the customer reads (ADR-0048 §8): the quote header, the acknowledgement's default text. The agent writes the body. */
export const CustomerLanguage = { ES: 'es', EN: 'en' } as const;
export type CustomerLanguage = (typeof CustomerLanguage)[keyof typeof CustomerLanguage];
export const CUSTOMER_LANGUAGES: readonly CustomerLanguage[] = Object.freeze(Object.values(CustomerLanguage));

const IMAGE_WORD: Readonly<Record<CustomerLanguage, string>> = { es: 'imagen', en: 'image' };

/** ADR-0087 §7, §8: how an inline image reads where it cannot be shown (a text part, a client that draws no markdown, an image without its bytes), in the customer's language. */
export const imageLabelOf = (language: CustomerLanguage): ((alt: string) => string) => {
  const word = IMAGE_WORD[language];
  return (alt) => `[${word}: ${alt}]`;
};

/**
 * ADR-0087 §7: the bytes of the images a reply's signature shows, which leave with a MARKDOWN reply only and must fit in one e-mail with its files. The ONE rule of
 * `ReplyToCustomer` and `SendCommonReply`. The fields of a signature fill text and never change a reference, so a template answers as its rendered text does.
 */
export function signatureImagesBytes(signature: string | null, files: ReadonlyArray<{ readonly id: string; readonly size: number }>, format: MessageBodyFormat): number {
  if (signature === null || format !== 'MARKDOWN') return 0;
  const shown = new Set(inlineReferencesOf(signature, 'MARKDOWN').images);
  return files.reduce((sum, file) => (shown.has(file.id) ? sum + file.size : sum), 0);
}

/**
 * What a reply quotes of the conversation (ADR-0073 §3): nothing (default; the customer's mail program already shows its history), or the last customer
 * message cut where its signature or its quoted history starts.
 */
export const QuoteMode = { NONE: 'NONE', LAST_CUSTOMER_MESSAGE: 'LAST_CUSTOMER_MESSAGE' } as const;
export type QuoteMode = (typeof QuoteMode)[keyof typeof QuoteMode];
export const QUOTE_MODES: readonly QuoteMode[] = Object.freeze(Object.values(QuoteMode));

/** The undo window (ADR-0008), in whole seconds: 0 disables it, a minute is the most a customer should wait for nothing. */
export const MAX_UNDO_WINDOW_SECONDS = 60;

export interface ReplySettings {
  readonly undoWindowSeconds: number;
  readonly senderName: SenderNameOption;
  /** A template parsed by `parseSignatureTemplate`, or `null` for no signature. */
  readonly signature: string | null;
  readonly customerLanguage: CustomerLanguage;
  readonly quoteMode: QuoteMode;
}

/** What a product that never configured its replies uses (ADR-0048 §8, ADR-0073 §3): a 10 s window, the agent and product as sender, no signature, Spanish, no quote. */
export const DEFAULT_REPLY_SETTINGS: ReplySettings = Object.freeze({ undoWindowSeconds: 10, senderName: SenderNameOption.AGENT_AND_PRODUCT, signature: null, customerLanguage: CustomerLanguage.ES, quoteMode: QuoteMode.NONE });

export const isSenderNameOption = (value: unknown): value is SenderNameOption => typeof value === 'string' && (SENDER_NAME_OPTIONS as readonly string[]).includes(value);
export const isCustomerLanguage = (value: unknown): value is CustomerLanguage => typeof value === 'string' && (CUSTOMER_LANGUAGES as readonly string[]).includes(value);
export const isQuoteMode = (value: unknown): value is QuoteMode => typeof value === 'string' && (QUOTE_MODES as readonly string[]).includes(value);
export const isUndoWindowSeconds = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_UNDO_WINDOW_SECONDS;
