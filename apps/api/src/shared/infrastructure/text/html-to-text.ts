import { convert, type HtmlToTextOptions } from 'html-to-text';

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
