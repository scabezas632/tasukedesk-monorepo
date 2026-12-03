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
  return textWithImages(html, [], {});
}

/** `htmlToTextWithImages` with more selectors and formatters of the caller's (the e-mail body adds its tables, ADR-0137 §3): the same checks of the placeholders. */
function textWithImages(html: string, selectors: ReadonlyArray<{ selector: string; format: string; options?: Record<string, unknown> }>, formatters: Record<string, FormatCallback>): HtmlTextWithImages {
  const images: HtmlImage[] = [];
  const text = convert(html.replace(PLACEHOLDER_IN_HTML, ''), {
    wordwrap: false,
    formatters: {
      ...formatters,
      [IMAGE_FORMAT]: (elem, _walk, builder) => {
        const attribs = (elem.attribs ?? {}) as Readonly<Record<string, unknown>>; // htmlparser2's attributes: names to decoded values
        const attribute = (name: string): string => (typeof attribs[name] === 'string' ? attribs[name] : '');
        images.push({ src: attribute('src'), alt: attribute('alt') });
        builder.addInline(IMAGE_PLACEHOLDER, { noWordTransform: true });
      },
    },
    selectors: [...SKIPPED.filter((selector) => selector !== 'img').map((selector) => ({ selector, format: 'skip' })), { selector: 'img', format: IMAGE_FORMAT }, ...selectors],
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

/** Where a data table stands in a text (ADR-0137 §5): UTF-16 code units, like the link marks. */
export interface TextTableMark {
  readonly start: number;
  readonly length: number;
}

/** The text of an e-mail's HTML (ADR-0137 §3) and where its data tables stand in it. */
export interface EmailHtmlText {
  readonly text: string;
  readonly tables: TextTableMark[];
}

/** Private-use characters that bracket a data table while the HTML is being converted; none is left in the text. The HTML itself is never allowed to bring them. */
const TABLE_START = '\uE001';
const TABLE_END = '\uE002';
const TABLE_CHARS_IN_HTML = /[\uE001\uE002]|&#(?:0*5734[56]|x0*e00[12]);?/gi;
const TABLE_BRACKETS = new RegExp(`[${TABLE_START}${TABLE_END}]`, 'g');

/** A text converted with `EMAIL_TEXT_OPTIONS` without the characters that bracket its data tables (ADR-0137 §3), for a reader that needs only the words. */
export function withoutTableBrackets(text: string): string {
  return text.replace(TABLE_BRACKETS, '');
}

/** What a cell of a data table may hold (ADR-0137 §2): text, links, line breaks, paragraphs and inline formatting. Anything else (an image, a table, a form) makes it a layout table. */
const TEXT_CELL_ELEMENTS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'br', 'center', 'cite', 'code', 'del', 'div', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'ul', 'var', 'wbr',
]);
const TABLE_SECTIONS = new Set(['thead', 'tbody', 'tfoot']);
const childrenOf = (node: HtmlNode): HtmlNode[] => (Array.isArray(node.children) ? (node.children as HtmlNode[]) : []);
const nameOf = (node: HtmlNode): string => (node.type === 'tag' && typeof node.name === 'string' ? node.name.toLowerCase() : '');
const isBlankText = (node: HtmlNode): boolean => node.type !== 'tag' && (node.type === 'comment' || (node.type === 'text' && typeof node.data === 'string' && node.data.trim() === ''));

/** Whether every element under a cell is text-like: no image, no nested table, nothing that is not a text. */
function holdsOnlyText(node: HtmlNode): boolean {
  return childrenOf(node).every((child) => {
    const name = nameOf(child);
    if (child.type === 'text' || child.type === 'comment') return true;
    if (name === '') return child.type !== 'tag' && child.type !== 'script' && child.type !== 'style'; // a directive or CDATA: no content of ours
    return (TEXT_CELL_ELEMENTS.has(name) || name.includes(':')) && holdsOnlyText(child); // `o:p` of Outlook
  });
}

/**
 * ADR-0137 §2: a data table has at least 2 rows and 2 columns, only cells (`td`, `th`) in its rows, and cells that hold only text. A caption or anything else
 * `dataTable` would not write makes it a layout table, so no text is lost, and so does a table inside it or an image in a cell.
 */
function isDataTable(table: HtmlNode): boolean {
  const rows: HtmlNode[] = [];
  const collect = (parent: HtmlNode): boolean =>
    childrenOf(parent).every((child) => {
      const name = nameOf(child);
      if (isBlankText(child) || name === 'colgroup' || name === 'col') return true;
      if (name === 'tr') {
        rows.push(child);
        return true;
      }
      return TABLE_SECTIONS.has(name) && collect(child);
    });
  if (!collect(table) || rows.length < 2) return false;
  let widest = 0;
  for (const row of rows) {
    const cells = childrenOf(row).filter((child) => !isBlankText(child));
    if (!cells.every((cell) => ['td', 'th'].includes(nameOf(cell)) && holdsOnlyText(cell))) return false;
    widest = Math.max(widest, cells.length);
  }
  return widest >= 2;
}

const TABLE_FORMAT = 'emailTable';
type TableBuilder = Parameters<FormatCallback>[2];

/**
 * ADR-0137 §3: a data table is written by the `dataTable` formatter of html-to-text (aligned columns, the header as the customer wrote it), between
 * `TABLE_START` and `TABLE_END` so its place can be told; any other table is a block, and its rows and cells are blocks too (see `TABLE_SELECTORS`).
 * The brackets rely on html-to-text 10 (the `catalog:` range of `html-to-text`): `closeTable` is a method of the builder's prototype and `dataTable`
 * calls it once, synchronously, for its own table, so an own `closeTable` set for that call shadows it and is deleted after. The data-table tests of
 * `html-to-text.spec.ts` fail if either stops holding.
 */
const emailTable: FormatCallback = (elem, walk, builder, formatOptions) => {
  const dataTable = isDataTable(elem) ? (builder.options.formatters as Record<string, FormatCallback | undefined>)['dataTable'] : undefined;
  if (dataTable === undefined) {
    // any other table, and a data table should html-to-text ever lack its formatter: a block, never dropped
    builder.openBlock({ leadingLineBreaks: formatOptions.leadingLineBreaks });
    walk(elem.children, builder);
    builder.closeBlock({ trailingLineBreaks: formatOptions.trailingLineBreaks });
    return;
  }
  const closeTable = builder.closeTable.bind(builder);
  const marked: { closeTable?: TableBuilder['closeTable'] } = builder;
  marked.closeTable = (closing: NonNullable<Parameters<TableBuilder['closeTable']>[0]>) => closeTable({ ...closing, tableToString: (rows) => `${TABLE_START}${closing.tableToString(rows)}${TABLE_END}` });
  try {
    dataTable(elem, walk, builder, formatOptions);
  } finally {
    delete marked.closeTable;
  }
};

const TABLE_SELECTORS = [
  { selector: 'table', format: TABLE_FORMAT, options: { colSpacing: 3, leadingLineBreaks: 2, maxColumnWidth: 60, rowSpacing: 0, trailingLineBreaks: 2, uppercaseHeaderCells: false } },
  { selector: 'tr', format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } },
  { selector: 'td', format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } },
  { selector: 'th', format: 'block', options: { leadingLineBreaks: 1, trailingLineBreaks: 1 } },
];

/** The options of the e-mail body without its images (ADR-0137 §3): those of `htmlToText` plus the tables. Also what finds the signature in the HTML (ADR-0073 §2). */
export const EMAIL_TEXT_OPTIONS: HtmlToTextOptions = {
  ...HTML_TEXT_OPTIONS,
  formatters: { [TABLE_FORMAT]: emailTable },
  selectors: [...(HTML_TEXT_OPTIONS.selectors ?? []), ...TABLE_SELECTORS],
};

/** The text `htmlToEmailText` makes, without the characters that bracket the tables and the ones that stand for the images, and the marks of the tables in it. */
function withTableMarks(raw: string, placeImage: ((index: number) => string) | undefined): EmailHtmlText {
  const tables: TextTableMark[] = [];
  let text = '';
  let image = 0;
  let opened = -1;
  let last = 0;
  for (const match of raw.matchAll(/[\uE000-\uE002]/g)) {
    const char = match[0];
    if (char === IMAGE_PLACEHOLDER && placeImage === undefined) continue; // images were skipped: this one came with the HTML, as `htmlToText` leaves it
    text += raw.slice(last, match.index);
    last = match.index + 1;
    if (char === TABLE_START) opened = text.length;
    else if (char === TABLE_END) {
      if (opened >= 0 && text.length > opened) tables.push({ start: opened, length: text.length - opened });
      opened = -1;
    } else if (placeImage !== undefined) {
      text += placeImage(image);
      image += 1;
    }
  }
  return { text: text + raw.slice(last), tables };
}

/**
 * ADR-0137 §3, §5: the HTML of an e-mail as the text of its body: `htmlToText`, except that a data table (§2) comes out in aligned columns with its header
 * untouched, any other table one cell per block (never glued), and the place of each data table is returned (UTF-16 offsets of `text`). With `placeImage`
 * each `<img>` becomes what it returns (an empty string drops it), as `htmlToTextWithImages` places them (ADR-0105 §4); without it images are skipped, as in
 * `htmlToText`. Nothing is fetched.
 */
export function htmlToEmailText(html: string, placeImage?: (image: HtmlImage) => string): EmailHtmlText {
  const clean = html.replace(TABLE_CHARS_IN_HTML, '');
  if (placeImage === undefined) return withTableMarks(convert(clean, EMAIL_TEXT_OPTIONS), undefined);
  const { text, images } = textWithImages(clean, TABLE_SELECTORS, { [TABLE_FORMAT]: emailTable });
  return withTableMarks(text, (index) => placeImage(images[index] as HtmlImage));
}
