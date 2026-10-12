import type { ReplySettings } from '@tasuke/sdk';

/** The smart fields a product signature may hold (ADR-0048 §8, decision P6). The API is the authority and refuses any other one; the panel lists these and previews them. */
export const SIGNATURE_FIELDS = ['agent.displayName', 'product.name', 'team.name', 'ticket.number'] as const;
export type SignatureField = (typeof SIGNATURE_FIELDS)[number];

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** The template filled with sample values, in one pass, as the API fills it when a reply is written. A field it does not know stays as it was written. */
export const previewSignature = (template: string, values: Readonly<Record<SignatureField, string>>): string =>
  template.replace(FIELD, (match, name: string) => (SIGNATURE_FIELDS as readonly string[]).includes(name) ? values[name as SignatureField] : match);

/** The fields of a template the API would refuse, in the order they appear: the screen says so before the admin saves. */
export const unknownSignatureFields = (template: string): string[] =>
  [...template.matchAll(FIELD)].map(([, name]) => name ?? '').filter((name) => !(SIGNATURE_FIELDS as readonly string[]).includes(name));

/**
 * The longest signature the API keeps, in CHARACTERS: the code points of the trimmed NFC text, the unit the API counts (never UTF-16 units, which an HTML
 * `maxlength` counts: it would cut a signature with emoji or decomposed accents short).
 */
export const MAX_SIGNATURE_CHARACTERS = 1000;
export const signatureTooLong = (text: string): boolean => [...text.trim().normalize('NFC')].length > MAX_SIGNATURE_CHARACTERS;

export type { ReplySettings };
