/**
 * What a client checks before it uploads a customer's file (ADR-0111 §6): the default limits of an installation for a message that comes in (ADR-0049 §2) and
 * the extensions of its default allowlist (ADR-0049 §3). A copy of the API's defaults, because the SDK has no runtime workspace dependency:
 * `apps/api/test/sdk-customer-attachment-rules.spec.ts` fails when the two drift. A help only: the API decides, and an installation may change its limits or add
 * types.
 */
export const CUSTOMER_ATTACHMENT_RULES = Object.freeze({
  /** One file. */
  maxFileBytes: 10 * 1024 * 1024,
  /** The files of one message. */
  maxFilesPerMessage: 10,
  /** The files of one message, together. */
  maxMessageBytes: 25 * 1024 * 1024,
  /** The extensions a file may have, lower case and without the dot. */
  extensions: Object.freeze(['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'webp', 'heic', 'heif', 'bmp', 'dib', 'tif', 'tiff', 'avif', 'pdf', 'txt', 'text', 'csv', 'log', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'eml', 'webm', 'mp4', 'm4v'] as const),
});

/**
 * The extension a file name claims, lower case, as the API reads it: `undefined` without a dot, with only a leading one (`.bashrc`) or with a trailing one.
 * A name without an extension claims no type, so a client lets the API decide from the content instead of refusing it; the drift test pins it to the API.
 */
export function customerAttachmentExtensionOf(name: string): string | undefined {
  const dot = name.lastIndexOf('.');
  return dot <= 0 || dot === name.length - 1 ? undefined : name.slice(dot + 1).toLowerCase();
}
