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
