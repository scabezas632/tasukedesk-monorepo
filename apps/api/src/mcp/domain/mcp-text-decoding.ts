/**
 * ADR-0157 §4: how the bytes of a text attachment become the text the customer's e-mail is replaced in. Shared by `get_attachment` and the download, so no text
 * file reaches an agent without passing through here. A file that is not UTF-8 (UTF-16 is common in Windows logs) would otherwise keep its e-mail unmatched.
 *
 * By byte order mark: UTF-8 (kept in the text, as today), UTF-16LE and UTF-16BE (dropped). Without one, a file whose bytes are mostly NUL on one side is UTF-16 of that
 * endianness; any other is strict UTF-8, or Windows-1252 when it is not valid UTF-8. The result is always served as UTF-8.
 */

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const utf16le = new TextDecoder('utf-16le', { fatal: false });
const windows1252 = new TextDecoder('windows-1252');

/** The share of bytes (one in this many) that must be NUL, and how much the NULs of one parity must outnumber the other's, to take a file with no mark for UTF-16. */
const MIN_NUL_SHARE = 4;
const PARITY_DOMINANCE = 4;

const hasPrefix = (bytes: Uint8Array, ...prefix: number[]): boolean => prefix.every((byte, index) => bytes[index] === byte);

function swapped(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    out[index] = bytes[index + 1] as number;
    out[index + 1] = bytes[index] as number;
  }
  if (bytes.length % 2 === 1) out[bytes.length - 1] = bytes[bytes.length - 1] as number;
  return out;
}

/** `'le'` or `'be'` when the bytes without a mark are UTF-16 of that endianness (ASCII letters leave a NUL in the high byte), else `undefined`. */
function utf16WithoutMark(bytes: Uint8Array): 'le' | 'be' | undefined {
  let even = 0;
  let odd = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] !== 0) continue;
    if (index % 2 === 0) even += 1;
    else odd += 1;
  }
  if ((even + odd) * MIN_NUL_SHARE < bytes.length) return undefined;
  if (odd >= even * PARITY_DOMINANCE && odd > 0) return 'le';
  if (even >= odd * PARITY_DOMINANCE && even > 0) return 'be';
  return undefined;
}

export function decodeMcpText(bytes: Uint8Array): string {
  if (hasPrefix(bytes, 0xff, 0xfe)) return utf16le.decode(bytes.subarray(2));
  if (hasPrefix(bytes, 0xfe, 0xff)) return utf16le.decode(swapped(bytes.subarray(2)));
  if (!hasPrefix(bytes, 0xef, 0xbb, 0xbf)) {
    const endianness = utf16WithoutMark(bytes);
    if (endianness === 'le') return utf16le.decode(bytes);
    if (endianness === 'be') return utf16le.decode(swapped(bytes));
  }
  try {
    return utf8.decode(bytes);
  } catch {
    return windows1252.decode(bytes);
  }
}
