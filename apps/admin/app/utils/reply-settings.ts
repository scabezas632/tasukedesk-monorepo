import type { ReplySettings, SignatureAttachment } from '@tasuke/sdk';
import { problemCode, problemReason } from './problem';
import { INLINE_IMAGE_TYPES } from './rich-text';
import { fillTemplateAsText } from './template-fields';

/** The smart fields a product signature may hold (ADR-0048 §8, decision P6). The API is the authority and refuses any other one; the panel lists these and previews them. */
export const SIGNATURE_FIELDS = ['agent.displayName', 'product.name', 'team.name', 'ticket.number'] as const;
export type SignatureField = (typeof SIGNATURE_FIELDS)[number];

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;

/**
 * The template filled with sample values, in one pass, as the API fills it when a reply is written: the signature is markdown of the subset (ADR-0087 §5), so each
 * value goes in as literal text, escaped; a name with `**` or `[` never formats or links. A field it does not know stays as it was written.
 */
export const previewSignature = (template: string, values: Readonly<Record<SignatureField, string>>): string => fillTemplateAsText(template, values);

/** The fields of a template the API would refuse, in the order they appear: the screen says so before the admin saves. */
export const unknownSignatureFields = (template: string): string[] =>
  [...template.matchAll(FIELD)].map(([, name]) => name ?? '').filter((name) => !(SIGNATURE_FIELDS as readonly string[]).includes(name));

/**
 * The longest signature the API keeps, in CHARACTERS of its markdown (ADR-0087 A3): the code points of the trimmed NFC text, the unit the API counts (never UTF-16
 * units, which an HTML `maxlength` counts: it would cut a signature with emoji or decomposed accents short).
 */
export const MAX_SIGNATURE_CHARACTERS = 2000;
export const signatureTooLong = (text: string): boolean => [...text.trim().normalize('NFC')].length > MAX_SIGNATURE_CHARACTERS;

/** ADR-0087 §5, assumption A6: the signature's own files (a logo), at most three raster images of 1 MiB each. The API judges them again. */
export const MAX_SIGNATURE_FILES = 3;
export const MAX_SIGNATURE_FILE_BYTES = 1024 * 1024;

/** The BFF routes of the signature's files: the panel never sees the API, its token or the store. `inline` asks for the preview of the image. */
export const signatureFilesUrl = (productId: string): string => `/api/products/${encodeURIComponent(productId)}/reply-settings/signature-attachments`;
export const signatureFileUrl = (productId: string, fileId: string, inline = false): string =>
  `${signatureFilesUrl(productId)}/${encodeURIComponent(fileId)}${inline ? '?disposition=inline' : ''}`;

/** What the panel refuses before uploading a file of the signature, with the code of the API's own refusal; `undefined` when it may go. */
export function signatureFileRefusalOf(file: { readonly size: number; readonly type: string }, files: readonly unknown[]): string | undefined {
  if (files.length >= MAX_SIGNATURE_FILES) return 'TOO_MANY_ATTACHMENTS';
  if (file.size === 0) return 'INVALID_ATTACHMENT';
  if (!INLINE_IMAGE_TYPES.has(file.type)) return 'ATTACHMENT_TYPE_NOT_ALLOWED';
  if (file.size > MAX_SIGNATURE_FILE_BYTES) return 'ATTACHMENT_TOO_LARGE';
  return undefined;
}

/** An image of the signature the editor draws: one the scanner let through, and not one it could not look into (ADR-0193 §4), which shows its name. */
export const isShownSignatureFile = (file: Pick<SignatureAttachment, 'scanStatus'>): boolean => file.scanStatus !== 'PENDING' && file.scanStatus !== 'INFECTED' && file.scanStatus !== 'UNSCANNABLE';

type Api = (url: string, options?: { method: string; body?: unknown }) => Promise<unknown>;

/** A call on the signature's files: a refusal is an answer with its code and its fixed reason (`ATTACHMENT_IN_USE`), never a rejection. */
export type SignatureFileOutcome<T extends object = object> = ({ readonly ok: true } & T) | { readonly ok: false; readonly code: string; readonly reason?: string };

async function attempt<T extends object>(call: () => Promise<T>): Promise<SignatureFileOutcome<T>> {
  try {
    return { ok: true, ...(await call()) };
  } catch (error) {
    const reason = problemReason(error);
    return { ok: false, code: problemCode(error), ...(reason === undefined ? {} : { reason }) };
  }
}

/** The signature's files, for its administrator (the API decides who). */
export const listSignatureFiles = async (api: Api, productId: string): Promise<SignatureAttachment[]> => ((await api(signatureFilesUrl(productId))) as { items: SignatureAttachment[] }).items;

/** What the settings page may do with the signature's own files; each answers its outcome, a refusal included. */
export interface SignatureFileActions {
  readonly upload: (file: File) => Promise<SignatureFileOutcome<{ readonly file: SignatureAttachment }>>;
  readonly remove: (fileId: string) => Promise<SignatureFileOutcome>;
}

export const uploadSignatureFile = (api: Api, productId: string, file: File): Promise<SignatureFileOutcome<{ readonly file: SignatureAttachment }>> =>
  attempt(async () => {
    const form = new FormData();
    form.append('file', file);
    return { file: (await api(signatureFilesUrl(productId), { method: 'POST', body: form })) as SignatureAttachment };
  });

export const removeSignatureFile = (api: Api, productId: string, fileId: string): Promise<SignatureFileOutcome> =>
  attempt(async () => {
    await api(signatureFileUrl(productId, fileId), { method: 'DELETE' });
    return {};
  });

export type { ReplySettings, SignatureAttachment };
