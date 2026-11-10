/**
 * ADR-0108: every way out of the panel from a ticket's content. A web address (http or https only) of another site opens `/redirect`, which shows where it leads before
 * the agent goes; an address of the panel itself stays direct. The one place that decides it, for the bodies of every format, so all their links behave alike.
 * An address is personal data, like the body it comes from: nothing here logs it.
 */

/** The panel's page every link of a ticket to another site goes through (`pages/redirect.vue`). */
export const REDIRECT_PATH = '/redirect';
/** Every link of a ticket's content: a new tab with no way back to the panel, no `Referer`, and no endorsement of the address for a search engine. */
export const MESSAGE_LINK_REL = 'noopener noreferrer nofollow';

/** A space or a control anywhere: the URL parser would drop or reinterpret it, so the address read would not be the one written. */
const SPACE_OR_CONTROL = /[\s\p{Cc}]/u;

/** The address as an absolute http or https URL with a host, or undefined for anything else (another scheme, a path, a space, an address that does not parse). */
export function webAddressOf(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || SPACE_OR_CONTROL.test(value)) return undefined;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '' ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The redirect page for an address, which travels whole and encoded in the query. */
export const redirectHref = (href: string): string => `${REDIRECT_PATH}?url=${encodeURIComponent(href)}`;

/** Where a link of a ticket leads: a page of the panel (`panelOrigin`, the origin it is served from) directly, any other site through the redirect page. */
export const outboundHref = (address: URL, panelOrigin: string): string => (address.origin === panelOrigin ? address.href : redirectHref(address.href));

/** A piece of a text: its words, or a web address as written, with the link it opens. */
export type LinkedPart = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'link'; readonly text: string; readonly href: string };

/** The start of a candidate address, and the characters it runs through: up to a space, a control, a quote or an angle bracket (an e-mail's `texto <url>`). */
const CANDIDATE = /https?:\/\/[^\s<>"\p{Cc}]+/giu;
/** A letter or a digit just before `http`: the scheme is part of a word, not an address. */
const WORD = /[\p{L}\p{N}]/u;
/** What ends a sentence, or quotes the address, rather than belonging to it. */
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', "'", '*', '»', '”', '’']);
/** A closing bracket belongs to the address only while it closes one the address opened (`…/wiki/Tasuke_(ayuda)`). */
const OPENING: Readonly<Record<string, string>> = { ')': '(', ']': '[' };

const count = (text: string, char: string): number => text.split(char).length - 1;

/** The candidate without the punctuation that follows it in the sentence: final marks and closing brackets it did not open, repeatedly (`(…/a).`). */
function withoutTrailing(candidate: string): string {
  let address = candidate;
  for (;;) {
    const last = address.at(-1) ?? '';
    const opening = OPENING[last];
    const unbalanced = opening !== undefined && count(address, last) > count(address, opening);
    if (!TRAILING.has(last) && !unbalanced) return address;
    address = address.slice(0, -1);
  }
}

/**
 * ADR-0108 §2, §6: the bare http and https addresses of a text as links whose words are the address itself, without the punctuation that follows it; everything else stays
 * text, every character in its order. Nothing here is HTML: the caller draws text parts as text.
 */
export function linkedParts(text: string, panelOrigin: string): LinkedPart[] {
  const parts: LinkedPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(CANDIDATE)) {
    if (match.index > 0 && WORD.test(text[match.index - 1] ?? '')) continue;
    const written = withoutTrailing(match[0]);
    const address = webAddressOf(written);
    if (address === undefined) continue;
    if (match.index > cursor) parts.push({ kind: 'text', text: text.slice(cursor, match.index) });
    parts.push({ kind: 'link', text: written, href: outboundHref(address, panelOrigin) });
    cursor = match.index + written.length;
  }
  if (cursor < text.length) parts.push({ kind: 'text', text: text.slice(cursor) });
  return parts;
}

/** What the redirect page shows: the whole address as the browser opens it, its host in ASCII and, for an internationalized one, the same host in its own letters. */
export interface RedirectTarget {
  readonly href: string;
  /** `href` around its host, so the page highlights the host where it really is: what comes before it, the host, what follows it. */
  readonly hrefParts: readonly [before: string, host: string, after: string];
  readonly host: string;
  readonly unicodeHost: string | undefined;
}

/** The address the redirect page was given (`?url=`), or undefined when it offers nothing to open: missing, repeated, or not an http or https address. */
export function redirectTargetOf(raw: unknown): RedirectTarget | undefined {
  const address = webAddressOf(raw);
  if (address === undefined) return undefined;
  const unicode = unicodeHostOf(address.hostname);
  return { href: address.href, hrefParts: hrefPartsOf(address), host: address.hostname, unicodeHost: unicode === address.hostname ? undefined : unicode };
}

/**
 * The host's place in `href`: after the scheme and any user name and password, which may imitate a host of their own (`https://banco.example@evil.example`). A search for
 * the host's text would find the imitation first. Without a place (it never happens for a parsed http or https address), nothing is highlighted.
 */
function hrefPartsOf(address: URL): readonly [string, string, string] {
  const { href, protocol, username, password, hostname } = address;
  const credentials = username === '' && password === '' ? '' : `${username}${password === '' ? '' : `:${password}`}@`;
  const start = protocol.length + 2 + credentials.length;
  return href.startsWith(hostname, start) ? [href.slice(0, start), hostname, href.slice(start + hostname.length)] : [href, '', ''];
}

/**
 * The host with each `xn--` label in its own letters (RFC 3492), so that a host imitating another one with look-alike letters shows both forms side by side. The URL parser
 * already validated the labels (IDNA); a label that does not decode here stays as written. Browsers have no such function (Node's `domainToUnicode` is Node's only).
 */
export function unicodeHostOf(host: string): string {
  return host
    .split('.')
    .map((label) => (label.toLowerCase().startsWith('xn--') ? (decodePunycode(label.slice(4)) ?? label) : label))
    .join('.');
}

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const MAX_INT = 0x7fffffff;

/** RFC 3492 §6.1: the bias for the next delta. */
function adapt(delta: number, points: number, first: boolean): number {
  let scaled = first ? Math.floor(delta / DAMP) : delta >> 1;
  scaled += Math.floor(scaled / points);
  let k = 0;
  for (; scaled > ((BASE - T_MIN) * T_MAX) >> 1; k += BASE) scaled = Math.floor(scaled / (BASE - T_MIN));
  return k + Math.floor(((BASE - T_MIN + 1) * scaled) / (scaled + SKEW));
}

/** RFC 3492 §5: `a`–`z` are 0–25 and `0`–`9` are 26–35; anything else is no digit. */
function digitOf(char: string): number {
  const code = char.toLowerCase().charCodeAt(0);
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  if (code >= 0x30 && code <= 0x39) return code - 0x30 + 26;
  return BASE;
}

/** RFC 3492 §6.2: the letters of one encoded label (without its `xn--`), or undefined when it does not decode to any. */
function decodePunycode(input: string): string | undefined {
  const delimiter = input.lastIndexOf('-');
  const output = [...input.slice(0, Math.max(delimiter, 0))].map((char) => char.codePointAt(0) ?? 0);
  if (output.some((code) => code >= 0x80)) return undefined;
  let n = 0x80;
  let bias = 72;
  let i = 0;
  for (let index = delimiter > 0 ? delimiter + 1 : 0; index < input.length; ) {
    const previous = i;
    for (let weight = 1, k = BASE; ; k += BASE) {
      const digit = digitOf(input[index++] ?? '');
      if (digit >= BASE || digit > Math.floor((MAX_INT - i) / weight)) return undefined;
      i += digit * weight;
      const threshold = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < threshold) break;
      if (weight > Math.floor(MAX_INT / (BASE - threshold))) return undefined;
      weight *= BASE - threshold;
    }
    const length = output.length + 1;
    bias = adapt(i - previous, length, previous === 0);
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff) return undefined;
    output.splice(i, 0, n);
    i += 1;
  }
  return output.length === 0 ? undefined : String.fromCodePoint(...output);
}
