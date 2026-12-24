import { convert, type FormatCallback, type HtmlToTextOptions } from 'html-to-text';
import { HTML_TEXT_OPTIONS, withoutTableBrackets } from '../../../shared/infrastructure/text/html-to-text.js';

/** The blocks mail programs mark as the signature (ADR-0073 §2): Gmail's `div.gmail_signature` and Outlook's `#Signature` (`SignatureN` too). */
const SIGNATURE_BLOCKS = ['div.gmail_signature', '#Signature', 'div[id^="Signature"]'];

/**
 * The beginning of the first HTML-marked signature as text: its first non-blank line, without the `[url]` html-to-text appends to a link and at most
 * 60 characters, enough to find it in the body. `null` when the HTML marks no signature. `options` are those of the conversion the body came from
 * (ADR-0137 §3 writes the cells of a table one per block), so the head reads as the body does.
 */
export function signatureHeadOf(html: string, options: HtmlToTextOptions = HTML_TEXT_OPTIONS): string | null {
  const text = convert(html, { ...options, baseElements: { selectors: SIGNATURE_BLOCKS, orderBy: 'occurrence', returnDomByDefault: false } });
  const line = withoutTableBrackets(text).split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  const address = line.indexOf('[');
  const head = (address < 0 ? line : line.slice(0, address)).trim().slice(0, 60);
  return head === '' ? null : head;
}

/** The `cid:` images of the HTML, in document order: the referenced `Content-ID` (lower-cased, without the scheme) and the `alt` text. Never fetches anything. */
export function cidImagesOf(html: string): Array<{ contentId: string; alt: string }> {
  const images: Array<{ contentId: string; alt: string }> = [];
  const collect: FormatCallback = (element) => {
    const attributes: unknown = element.attribs;
    const read = (name: string): string => {
      const value: unknown = typeof attributes === 'object' && attributes !== null ? (attributes as Record<string, unknown>)[name] : undefined;
      return typeof value === 'string' ? value : '';
    };
    const src = read('src').trim();
    if (!/^cid:/i.test(src)) return;
    let contentId = src.slice(4);
    try {
      contentId = decodeURIComponent(contentId);
    } catch {
      // a malformed escape: keep the reference as written
    }
    images.push({ contentId: contentId.toLowerCase(), alt: read('alt') });
  };
  convert(html, { wordwrap: false, formatters: { collect }, selectors: [{ selector: 'img', format: 'collect' }] });
  return images;
}

/** A web link of the HTML (ADR-0108 §4): its visible text (whitespace collapsed, NFC) and its `href` as written (entities decoded). PERSONAL DATA. */
export interface HtmlAnchor {
  readonly text: string;
  readonly href: string;
}

/** What never shows as text inside a link, as `htmlToText` skips it: images and what is not content. */
const TEXTLESS = new Set(['img', 'picture', 'svg', 'object', 'iframe', 'script', 'style', 'head']);
type HtmlNode = { readonly type?: unknown; readonly name?: unknown; readonly data?: unknown; readonly attribs?: unknown; readonly children?: unknown };
const attributeOf = (node: HtmlNode, name: string): string => {
  const value: unknown = typeof node.attribs === 'object' && node.attribs !== null ? (node.attribs as Record<string, unknown>)[name] : undefined;
  return typeof value === 'string' ? value : '';
};
/** The text of a node, `<br>` as a space: what a reader sees of a link. */
function textOf(node: HtmlNode): string {
  if (node.type === 'text') return typeof node.data === 'string' ? node.data : '';
  if (typeof node.name === 'string' && TEXTLESS.has(node.name.toLowerCase())) return '';
  if (node.name === 'br') return ' ';
  return Array.isArray(node.children) ? (node.children as HtmlNode[]).map(textOf).join('') : '';
}

/** The `http`/`https` links of the HTML, in document order, each with its visible text; a link with no text is left out. Never fetches anything. */
export function anchorsOf(html: string): HtmlAnchor[] {
  const anchors: HtmlAnchor[] = [];
  const collect: FormatCallback = (element) => {
    const node = element as HtmlNode;
    const href = attributeOf(node, 'href').trim();
    const text = textOf(node).replace(/\s+/g, ' ').trim().normalize('NFC');
    if (/^https?:\/\//i.test(href) && text !== '') anchors.push({ text, href });
  };
  convert(html, { wordwrap: false, formatters: { collect }, selectors: [{ selector: 'a', format: 'collect' }] });
  return anchors;
}
