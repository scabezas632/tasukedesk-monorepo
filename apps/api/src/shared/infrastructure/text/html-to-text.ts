import { convert, type FormatCallback, type HtmlToTextOptions } from 'html-to-text';

/** What HTML loses on its way to text (ADR-0048 §6): scripts, styles, every image (remote ones track the reader) and anything hidden from the reader. */
const SKIPPED = ['head', 'script', 'style', 'img', 'picture', 'svg', 'object', 'iframe', '[hidden]', '[style*="display:none"]', '[style*="display: none"]', '[style*="visibility:hidden"]', '[style*="visibility: hidden"]'];

/** The options behind `htmlToText`, for an adapter that converts a part of the HTML with the same rules (the e-mail signature, ADR-0073 §2). */
export const HTML_TEXT_OPTIONS: HtmlToTextOptions = { wordwrap: false, selectors: SKIPPED.map((selector) => ({ selector, format: 'skip' })) };

/**
 * The HTML as sanitized text: no scripts, styles, images or hidden elements; links as text and URL. Shared by the adapters that receive HTML from outside
 * (inbound e-mail, the Zendesk import), so none of them imports another context's infrastructure.
 */
export const htmlToText = (html: string): string => convert(html, HTML_TEXT_OPTIONS);

/** Where an image stood in the text of `htmlToTextWithImages`: a private-use character, which the HTML itself is never allowed to bring. */
export const IMAGE_PLACEHOLDER = '';

/** An `<img>` of the HTML as it was written: its source and its alternative text, each empty when it has none. Data only: nothing is fetched. */
export interface HtmlImage {
  readonly src: string;
  readonly alt: string;
}

/** The text of the HTML with one `IMAGE_PLACEHOLDER` where each of `images` stood, in the same order. */
export interface HtmlTextWithImages {
  readonly text: string;
  readonly images: readonly HtmlImage[];
}

/** The placeholder as the HTML could write it: the character itself or a numeric reference to it. */
const PLACEHOLDER_IN_HTML = /|&#(?:0*57344|x0*e000);?/gi;
const IMAGE_FORMAT = 'imagePlaceholder';

/**
 * ADR-0105 §4: the HTML as `htmlToText` makes it, except that each `<img>` leaves `IMAGE_PLACEHOLDER` where it stood and is listed with its `src` and `alt`, so
 * the caller can place the images it recognizes; nothing is fetched. An image inside something skipped (a `<picture>`, a hidden element) is not listed. The
 * placeholder the HTML brings itself is removed first, so every one in the text is an image; should their count ever differ from the images listed, no image
 * is listed and the text has none.
 */
export function htmlToTextWithImages(html: string): HtmlTextWithImages {
  const images: HtmlImage[] = [];
  const text = convert(html.replace(PLACEHOLDER_IN_HTML, ''), {
    wordwrap: false,
    formatters: {
      [IMAGE_FORMAT]: (elem, _walk, builder) => {
        const attribs = (elem.attribs ?? {}) as Readonly<Record<string, unknown>>; // htmlparser2's attributes: names to decoded values
        const attribute = (name: string): string => (typeof attribs[name] === 'string' ? attribs[name] : '');
        images.push({ src: attribute('src'), alt: attribute('alt') });
        builder.addInline(IMAGE_PLACEHOLDER, { noWordTransform: true });
      },
    },
    selectors: [...SKIPPED.filter((selector) => selector !== 'img').map((selector) => ({ selector, format: 'skip' })), { selector: 'img', format: IMAGE_FORMAT }],
  });
  return text.split(IMAGE_PLACEHOLDER).length - 1 === images.length ? { text, images } : { text: text.replaceAll(IMAGE_PLACEHOLDER, ''), images: [] };
}

/** A web link of the HTML (ADR-0108 §5): its visible text (whitespace collapsed, NFC) and its `href` as written (entities decoded, trimmed). PERSONAL DATA. */
export interface HtmlAnchor {
  readonly text: string;
  readonly href: string;
}

/** Where a link stands in a text (ADR-0108 §5): its visible text, the ` [url]` or ` <url>` right after it that the panel hides, and its address. PERSONAL DATA. */
export interface TextLinkMark {
  readonly start: number;
  readonly length: number;
  readonly hiddenStart: number;
  readonly hiddenLength: number;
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

const WEB_ADDRESS = /^https?:\/\//i;

/** ADR-0108 §5: the `http`/`https` links of the HTML, in document order, each with its visible text; a link with no text is left out. Never fetches anything. */
export function htmlAnchorsOf(html: string): HtmlAnchor[] {
  const anchors: HtmlAnchor[] = [];
  const collect: FormatCallback = (element) => {
    const node = element as HtmlNode;
    const href = attributeOf(node, 'href').trim();
    const text = textOf(node).replace(/\s+/g, ' ').trim().normalize('NFC');
    if (WEB_ADDRESS.test(href) && text !== '') anchors.push({ text, href });
  };
  convert(html, { wordwrap: false, formatters: { collect }, selectors: [{ selector: 'a', format: 'collect' }] });
  return anchors;
}

/** An address as a text shows it after a link's text: ` [url]`, as `htmlToText` writes it, or ` <url>`, as an e-mail's text does (ADR-0048 §6). */
const ADDRESS_AFTER_TEXT = /[ \t]*(?:<(https?:\/\/[^\s<>]+)>|\[(https?:\/\/[^\s[\]]+)\])/gi;
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

/**
 * Where `label` ends the text of its line up to `end`, comparing each run of whitespace as one space: the offset it starts at, or `null`. The label must start
 * the line or follow a character that is not part of a word, so `lace` never marks the end of `enlace`.
 */
function labelStart(text: string, lineStart: number, end: number, label: string): number | null {
  let at = end;
  for (let index = label.length - 1; index >= 0; index -= 1) {
    const char = label[index] as string;
    if (char === ' ') {
      if (at <= lineStart || !/\s/.test(text[at - 1] as string)) return null;
      while (at > lineStart && /\s/.test(text[at - 1] as string)) at -= 1;
    } else {
      if (at <= lineStart || text[at - 1] !== char) return null;
      at -= 1;
    }
  }
  return at > lineStart && WORD_CHAR.test(text[at - 1] as string) ? null : at;
}

/**
 * ADR-0108 §5, §6: the marks of the links of `text` that `anchors` (the links of the HTML it was made from) confirm: an `http`/`https` address right after a
 * text, on the same line, that is the text of a link of the HTML with exactly that address. Conservative: an address no link has, a text that does not
 * agree, or two texts of links with that address that both fit leave it unmarked, so its address stays visible. Offsets are UTF-16 code units of `text`.
 */
export function linkMarksOf(text: string, anchors: readonly HtmlAnchor[]): TextLinkMark[] {
  if (anchors.length === 0) return [];
  const marks: TextLinkMark[] = [];
  for (const match of text.matchAll(ADDRESS_AFTER_TEXT)) {
    const href = match[1] ?? match[2] ?? '';
    const lineStart = text.lastIndexOf('\n', match.index - 1) + 1;
    const labels = new Set(anchors.filter((anchor) => anchor.href === href).map((anchor) => anchor.text));
    const starts = new Set([...labels].map((label) => labelStart(text, lineStart, match.index, label)).filter((start): start is number => start !== null && start < match.index));
    const [start] = starts;
    if (starts.size !== 1 || start === undefined) continue;
    marks.push({ start, length: match.index - start, hiddenStart: match.index, hiddenLength: match[0].length, href });
  }
  return marks;
}
