import { BRAND_FONT_WOFF2 } from '../brand/brand-font.js';

/**
 * The family the widget writes in by default (ADR-0107 point 1): Plus Jakarta Sans, weights 400 to 800 in one variable file, cut to Latin. It is registered under a
 * name of its own, so it never stands in for a Plus Jakarta Sans the host page loads, nor changes any text of the page.
 */
export const BRAND_FONT_FAMILY = 'Tasuke Sans';

/** What the subset covers (provenance.json): Basic Latin, Latin-1, the dashes, quotes, bullet, ellipsis, single guillemets and the euro sign. */
export const UNICODE_RANGE = 'U+0020-007E, U+00A0-00FF, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2039-203A, U+20AC';

/** The font sets the face was added to: once per document, however many elements ask. */
const registered = new WeakSet<object>();

/** Whether another file of Tasuke on the page added it first: the widget's and the academy's (ADR-0170 §8) each carry it. Some browsers answer the family in quotes. */
const isAdded = (fonts: FontFaceSet): boolean => [...fonts].some(({ family }) => family.replace(/["']/g, '') === BRAND_FONT_FAMILY);

/**
 * Adds the bundled face to the document, once. A `@font-face` rule inside a shadow root is ignored by browsers, so it goes through the FontFace API, from the bytes
 * of the bundle: nothing is fetched, from Google Fonts or anywhere else, so the host's visitors are never sent to a third party. Where fonts cannot be added (a
 * strict policy, a test DOM), the next faces of `--_brand-font` draw the text. The document counts as registered only once `fonts.add` took the face, so a
 * refusal that may pass is tried again by a later mount.
 */
export function registerBrandFont(): void {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !('fonts' in document)) return;
  const fonts = document.fonts as FontFaceSet | undefined;
  if (fonts === undefined || registered.has(fonts)) return;
  try {
    if (isAdded(fonts)) return void registered.add(fonts);
    const bytes = Uint8Array.from(atob(BRAND_FONT_WOFF2), (char) => char.charCodeAt(0));
    const face = new FontFace(BRAND_FONT_FAMILY, bytes, { weight: '400 800', style: 'normal', unicodeRange: UNICODE_RANGE, display: 'swap' });
    fonts.add(face);
    registered.add(fonts);
    void face.load().catch(() => undefined);
  } catch {
    // no bundled face: the fallback faces draw the text
  }
}
