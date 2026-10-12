/** RFC 5987 `attr-char`: what may stay as it is in `filename*`; the rest is percent-encoded UTF-8. */
const encodeExtended = (value: string): string => encodeURIComponent(value).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * `Content-Disposition` of a download (RFC 6266): `attachment` (saved, never opened by the browser) or `inline` (a preview), with the name the person gave the
 * file twice: plain ASCII for old clients (anything else becomes `_`) and exactly, as UTF-8, in `filename*`. Quotes, backslashes and control characters never
 * reach the header.
 */
export function contentDisposition(kind: 'attachment' | 'inline', filename: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is replaced
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeExtended(filename)}`;
}
