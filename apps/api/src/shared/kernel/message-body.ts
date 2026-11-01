import { attachmentReferencesOf, MAX_MARKDOWN_MESSAGE_BODY, parseMessageMarkdown, toPlainText, writeRejectionOf } from '@tasuke/contracts/message-markdown';
import type { MarkdownDocument, MarkdownRejection, MessageBodyFormat, PlainTextOptions } from '@tasuke/contracts/message-markdown';
import { Err, Ok } from './result.js';
import type { Result } from './result.js';

export { MESSAGE_BODY_FORMATS } from '@tasuke/contracts/message-markdown';
export type { MarkdownDocument, MessageBodyFormat } from '@tasuke/contracts/message-markdown';

/** ADR-0087 §1: the limit of a MARKDOWN body, on the stored markdown; the one number the contracts and the panel's counter read too. */
export const MAX_MARKDOWN_BODY = MAX_MARKDOWN_MESSAGE_BODY;

/** Why a markdown body is refused: a rule of the subset, or a reference to a file its owner does not carry (ADR-0087 §2, «Integridad de adjuntos»). */
export type MarkdownBodyRejection = MarkdownRejection | 'ATTACHMENT_NOT_LISTED';

/** The files a body shows inline (images) and names inline (files), each once, in body order. */
export interface InlineReferences {
  readonly images: readonly string[];
  readonly files: readonly string[];
}

/**
 * A markdown body of the subset whose every `attachment:` reference is one of `attachmentIds`, the files of the same owner (the message, the signature or the
 * quick reply). Whether a referenced image is one a browser shows inline is the caller's to check: it needs the files' rows. The check of a body being written,
 * so it also refuses what only a stored body may hold (`writeRejectionOf`); a stored body is read with `documentOf`, never through here.
 */
export function checkMarkdownBody(body: string, attachmentIds: readonly string[]): Result<{ document: MarkdownDocument; references: InlineReferences }, MarkdownBodyRejection> {
  const parsed = parseMessageMarkdown(body);
  if (!parsed.ok) return Err(parsed.reason);
  const rejection = writeRejectionOf(parsed.document);
  if (rejection !== undefined) return Err(rejection);
  const references = attachmentReferencesOf(parsed.document);
  if ([...references.images, ...references.files].some((id) => !attachmentIds.includes(id))) return Err('ATTACHMENT_NOT_LISTED');
  return Ok({ document: parsed.document, references });
}

/**
 * The plain text of a stored body (ADR-0087 §7, §8): a PLAIN body as it is; a MARKDOWN one derived from its document. A stored markdown body was checked when
 * it was written, so one that no longer parses is a broken store: a fault.
 */
export function plainTextOf(body: string, format: MessageBodyFormat, options: PlainTextOptions = {}): string {
  if (format === 'PLAIN') return body;
  return toPlainText(documentOf(body), options);
}

/** The document of a stored MARKDOWN body; one that does not parse is a broken store, a fault and not an outcome. */
export function documentOf(body: string): MarkdownDocument {
  const parsed = parseMessageMarkdown(body);
  if (!parsed.ok) throw new Error(`A stored markdown body does not parse: ${parsed.reason}`);
  return parsed.document;
}

/** ADR-0087 §9: the form the text search indexes, markdown without marks, with the text of the images and the names of the files, no link addresses. */
export function searchTextOf(body: string, format: MessageBodyFormat): string {
  return plainTextOf(body, format, { image: (alt) => alt, linkAddresses: false });
}

/** The inline references of a stored body: none for a PLAIN one. */
export function inlineReferencesOf(body: string, format: MessageBodyFormat): InlineReferences {
  return format === 'PLAIN' ? { images: [], files: [] } : attachmentReferencesOf(documentOf(body));
}
