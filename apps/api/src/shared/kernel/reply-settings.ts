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

/** The undo window (ADR-0008), in whole seconds: 0 disables it, a minute is the most a customer should wait for nothing. */
export const MAX_UNDO_WINDOW_SECONDS = 60;

export interface ReplySettings {
  readonly undoWindowSeconds: number;
  readonly senderName: SenderNameOption;
  /** A template parsed by `parseSignatureTemplate`, or `null` for no signature. */
  readonly signature: string | null;
  readonly customerLanguage: CustomerLanguage;
}

/** What a product that never configured its replies uses (ADR-0048 §8): a 10 s window, the agent and product as sender, no signature, Spanish. */
export const DEFAULT_REPLY_SETTINGS: ReplySettings = Object.freeze({ undoWindowSeconds: 10, senderName: SenderNameOption.AGENT_AND_PRODUCT, signature: null, customerLanguage: CustomerLanguage.ES });

export const isSenderNameOption = (value: unknown): value is SenderNameOption => typeof value === 'string' && (SENDER_NAME_OPTIONS as readonly string[]).includes(value);
export const isCustomerLanguage = (value: unknown): value is CustomerLanguage => typeof value === 'string' && (CUSTOMER_LANGUAGES as readonly string[]).includes(value);
export const isUndoWindowSeconds = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_UNDO_WINDOW_SECONDS;
