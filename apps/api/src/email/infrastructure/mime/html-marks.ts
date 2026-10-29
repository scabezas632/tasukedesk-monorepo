import { convert, type FormatCallback } from 'html-to-text';
import { HTML_TEXT_OPTIONS } from '../../../shared/infrastructure/text/html-to-text.js';

/** The blocks mail programs mark as the signature (ADR-0073 §2): Gmail's `div.gmail_signature` and Outlook's `#Signature` (`SignatureN` too). */
const SIGNATURE_BLOCKS = ['div.gmail_signature', '#Signature', 'div[id^="Signature"]'];

/**
 * The beginning of the first HTML-marked signature as text: its first non-blank line, without the `[url]` html-to-text appends to a link and at most
 * 60 characters, enough to find it in the body. `null` when the HTML marks no signature.
 */
export function signatureHeadOf(html: string): string | null {
  const text = convert(html, { ...HTML_TEXT_OPTIONS, baseElements: { selectors: SIGNATURE_BLOCKS, orderBy: 'occurrence', returnDomByDefault: false } });
  const line = text.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  const head = line.replace(/\s*\[.*$/, '').trim().slice(0, 60);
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
